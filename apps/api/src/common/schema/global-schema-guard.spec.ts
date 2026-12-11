/**
 * تست گارد اسکیمای سراسری — قفلِ باگِ گزارش‌شده.
 *
 * ## باگی که این فایل قفل می‌کند
 *
 * کاربر گزارش کرد **همهٔ** ای‌پی‌آی‌های زیر `/club/` (مشتریان، گروه‌ها،
 * کمپین‌ها، پیامک خودکار) با ۵۰۳ «زیرسافت پایگاه داده آماده نیست» شکست
 * می‌خورند. ریشه، جدول‌های باشگاه **نبود**: اولین کوئریِ همهٔ متدهای
 * `ClubController` یعنی `getBarberProfile()` روی `barber_profile` یک `findOne`
 * می‌زند که **همهٔ ستون‌های entity** را SELECT می‌کند و `barber_profile`
 * هیچ گارد عمومی نداشت (فقط یک لیست ثابت از چند ستون در
 * `BarberService.onModuleInit`). مستندات خود پروژه هم می‌گفت:
 * `slot-interval-minutes.sql` و `slug` هر دو 🟠 «هیچ گاردی ندارند».
 *
 * پس: اگر `barber_profile` حتی یک ستون کم داشته باشد → `ER_BAD_FIELD_ERROR`
 * → ۵۰۳ روی کل خانوادهٔ `/club/*`. رفع‌های قبلی روی جدول‌های باشگاه کار
 * می‌کردند و به همین دلیل «چند بار بررسی شد ولی درست نشد».
 *
 * این تست‌ها روی SQLite **واقعی** (نه mock) اجرا می‌شوند و دو حالت را می‌سنجند:
 *  ۱. از یک دیتابیسِ کاملاً خالی، کل اسکیما با گارد ساخته می‌شود (ترتیب FK).
 *  ۲. ستون/جدولِ جاافتادهٔ `barber_profile` و `customer_groups` ترمیم می‌شود و
 *     `GET /club/groups` دوباره جواب می‌دهد.
 */
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: {
    EVERY_HOUR: '0 0 * * * *',
    EVERY_10_MINUTES: '0 */10 * * * *',
  },
}));

import { join } from 'path';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import { ClubService } from 'src/club/club.service';
import { ClubCustomer } from 'src/club/entities/club-customer.entity';
import { CustomerGroup } from 'src/club/entities/customer-group.entity';
import { User } from 'src/users/entities/user.entity';
import { DataSource, SelectQueryBuilder } from 'typeorm';
import { BetterSqlite3QueryRunner } from 'typeorm/driver/better-sqlite3/BetterSqlite3QueryRunner';
import { AbstractSqliteDriver } from 'typeorm/driver/sqlite-abstract/AbstractSqliteDriver';
import { DateUtils } from 'typeorm/util/DateUtils';

import { GlobalSchemaGuard } from './global-schema-guard.service';
import { getSchemaBootReport, isSchemaComplete } from './schema-boot-report';

/* ───────────── پچ‌های سازگاری SQLite (فقط محیط تست) ─────────────
 * همان پچ‌های `club-sms.e2e.spec.ts`: typeorm با `timestamp`/`enum`/`char`
 * روی SQLite بالا نمی‌آید و پارامتر Date هم باید به رشتهٔ UTC تبدیل شود.
 */

const origStartTx = (
  BetterSqlite3QueryRunner.prototype as never as {
    startTransaction: (this: unknown, isolation?: string) => Promise<unknown>;
  }
).startTransaction;
(
  BetterSqlite3QueryRunner.prototype as never as Record<string, unknown>
).startTransaction = function (this: unknown, _isolation?: string) {
  return origStartTx.call(this, undefined);
};

const origQuery = (
  BetterSqlite3QueryRunner.prototype as never as {
    query: (
      this: unknown,
      sql: string,
      parameters?: unknown[],
      useStructuredResult?: boolean,
    ) => Promise<unknown>;
  }
).query;
(BetterSqlite3QueryRunner.prototype as never as Record<string, unknown>).query =
  function (
    this: unknown,
    sql: string,
    parameters?: unknown[],
    useStructuredResult?: boolean,
  ) {
    const normalized = (parameters ?? []).map(parameter =>
      parameter instanceof Date
        ? DateUtils.mixedDateToUtcDatetimeString(parameter)
        : parameter,
    );
    return origQuery.call(this, sql, normalized, useStructuredResult);
  };

const origNormalizeType = (
  AbstractSqliteDriver.prototype as never as {
    normalizeType: (
      this: { supportedDataTypes: string[] },
      column: Record<string, unknown>,
    ) => string;
  }
).normalizeType;
(
  AbstractSqliteDriver.prototype as never as Record<string, unknown>
).normalizeType = function (
  this: { supportedDataTypes: string[] },
  column: Record<string, unknown>,
) {
  let type = origNormalizeType.call(this, column);
  if (type === 'timestamp') type = 'datetime';
  else if (type === 'enum') type = 'varchar';
  else if (type === 'char') type = 'character';
  if (!this.supportedDataTypes.includes(type)) type = 'text';
  return type;
};

(
  SelectQueryBuilder.prototype as unknown as Record<string, unknown>
).createLockExpression = () => '';

let betterSqlite3: unknown;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  betterSqlite3 = require('better-sqlite3');
} catch {
  betterSqlite3 = null;
}

const maybeDescribe = betterSqlite3 ? describe : describe.skip;

async function buildDataSource(synchronize: boolean) {
  const dataSource = new DataSource({
    type: 'better-sqlite3',
    driver: betterSqlite3,
    database: ':memory:',
    entities: [join(__dirname, '../../**/*.entity.ts')],
    synchronize,
  });
  await dataSource.initialize();
  return dataSource;
}

/** همهٔ نام‌های ستونِ یک جدول، مستقیم از خود دیتابیس. */
async function columnsOf(
  dataSource: DataSource,
  table: string,
): Promise<Set<string>> {
  const rows = await dataSource.query(`PRAGMA table_info(\`${table}\`)`);
  return new Set((rows as Array<{ name: string }>).map(row => row.name));
}

async function tableExists(
  dataSource: DataSource,
  table: string,
): Promise<boolean> {
  const rows = await dataSource.query(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
    [table],
  );
  return Array.isArray(rows) && rows.length > 0;
}

const FLAG = 'ENABLE_SCHEMA_MUTATIONS';
let originalFlag: string | undefined;

function setFlag(value: string | undefined) {
  if (value === undefined) delete process.env[FLAG];
  else process.env[FLAG] = value;
}

maybeDescribe('GlobalSchemaGuard — گارد اسکیمای سراسری (real SQL)', () => {
  beforeAll(() => {
    originalFlag = process.env[FLAG];
  });

  afterEach(() => {
    setFlag(originalFlag);
  });

  it('از دیتابیس خالی کل اسکیما را با ترتیب FK می‌سازد (synchronize=خاموش)', async () => {
    setFlag('true');
    // شبیه production: `synchronize` خاموش است.
    const dataSource = await buildDataSource(false);

    try {
      expect(await tableExists(dataSource, 'user')).toBe(false);
      expect(await tableExists(dataSource, 'barber_profile')).toBe(false);
      expect(await tableExists(dataSource, 'club_customers')).toBe(false);

      const guard = new GlobalSchemaGuard(dataSource);
      await guard.ensureReady();

      // جدول‌های والد باید قبل از فرزند ساخته شده باشند؛ وگرنه MySQL کل
      // CREATE TABLE را با ERROR 1824 رد می‌کند و هیچ‌کدام ساخته نمی‌شد.
      for (const table of [
        'user',
        'provinces',
        'cities',
        'barber_profile',
        'customer_groups',
        'club_customers',
        'club_sms_campaigns',
        'club_automatic_sms_settings',
        'club_automatic_sms_logs',
        'bookings',
        'slot_holds',
        'user_subscriptions',
        'tickets',
        'wallets',
        'transactions',
      ]) {
        expect(await tableExists(dataSource, table)).toBe(true);
      }

      const report = getSchemaBootReport();
      expect(report?.mutationsEnabled).toBe(true);
      expect(isSchemaComplete(report)).toBe(true);
      expect(report?.missingTables).toEqual([]);
    } finally {
      await dataSource.destroy();
    }
  });

  it('ستون جاافتادهٔ barber_profile را ترمیم می‌کند و /club/groups دوباره جواب می‌دهد', async () => {
    setFlag('true');
    const dataSource = await buildDataSource(true);

    try {
      const userRepo = dataSource.getRepository(User);
      const barberRepo = dataSource.getRepository(BarberProfile);

      const user = (await userRepo.save(
        userRepo.create({
          fullName: 'آرایشگر تست',
          phone: '09120000001',
          password: 'x',
          roles: ['barber'],
        } as never),
      )) as unknown as User;
      await barberRepo.save(
        barberRepo.create({
          userId: user.id,
          salonName: 'پیرایش تست',
          address: 'تهران',
          isApproved: true,
        }),
      );

      const clubService = new ClubService(
        dataSource.getRepository(ClubCustomer),
        dataSource.getRepository(CustomerGroup),
        barberRepo,
        userRepo,
      );

      // حالت سالم: قبل از خراب‌کردن باید جواب بدهد.
      await expect(clubService.listGroups(user.id)).resolves.toBeDefined();

      // ── شبیه‌سازی production: دو شکاف واقعی ──
      // ۱) `barber_profile.slot_interval_minutes` (در هیچ گاردی نبود)
      await dataSource.query(
        'ALTER TABLE barber_profile DROP COLUMN slot_interval_minutes',
      );
      // ۲) کل جدول `customer_groups` (اگر فایل sql/ اجرا نشده باشد)
      await dataSource.query('DROP TABLE customer_groups');

      expect(
        (await columnsOf(dataSource, 'barber_profile')).has(
          'slot_interval_minutes',
        ),
      ).toBe(false);
      expect(await tableExists(dataSource, 'customer_groups')).toBe(false);

      // ❌ قبل از گارد: همان چیزی که در production به ۵۰۳ تبدیل می‌شود.
      await expect(clubService.listGroups(user.id)).rejects.toThrow(
        /no such column|no such table/i,
      );

      // ✅ بعد از گارد: ترمیم و پاسخ سالم.
      const guard = new GlobalSchemaGuard(dataSource);
      await guard.ensureReady();

      expect(
        (await columnsOf(dataSource, 'barber_profile')).has(
          'slot_interval_minutes',
        ),
      ).toBe(true);
      expect(await tableExists(dataSource, 'customer_groups')).toBe(true);

      const report = getSchemaBootReport();
      expect(isSchemaComplete(report)).toBe(true);
      expect(report?.createdTables).toContain('customer_groups');
      expect(report?.addedColumns.barber_profile).toContain(
        'slot_interval_minutes',
      );

      await expect(clubService.listGroups(user.id)).resolves.toBeDefined();
      // گروه‌های پیش‌فرض دوباره ساخته شده‌اند.
      const groups = await clubService.listGroups(user.id);
      expect(groups.length).toBeGreaterThan(0);
    } finally {
      await dataSource.destroy();
    }
  });

  it('با ENABLE_SCHEMA_MUTATIONS خاموش هیچ DDLی نمی‌زند ولی شکاف را گزارش می‌کند', async () => {
    setFlag('false');
    const dataSource = await buildDataSource(true);

    try {
      await dataSource.query(
        'ALTER TABLE barber_profile DROP COLUMN review_count',
      );

      const guard = new GlobalSchemaGuard(dataSource);
      await guard.ensureReady();

      // هیچ تغییری نداده...
      expect(
        (await columnsOf(dataSource, 'barber_profile')).has('review_count'),
      ).toBe(false);

      // ...ولی دقیقاً گفته چه چیزی کم است تا اپراتور فایل sql/ را بزند.
      const report = getSchemaBootReport();
      expect(report?.mutationsEnabled).toBe(false);
      expect(report?.missingColumns.barber_profile).toEqual(['review_count']);
      expect(isSchemaComplete(report)).toBe(false);
    } finally {
      await dataSource.destroy();
    }
  });

  it('نام ستون‌های قدیمی باشگاه را به نام entityهای فعلی migrate می‌کند', async () => {
    setFlag('true');
    const dataSource = await buildDataSource(true);

    try {
      await dataSource.query(
        'ALTER TABLE customer_groups RENAME COLUMN is_default TO isDefault',
      );
      await dataSource.query(
        'ALTER TABLE club_sms_campaigns RENAME COLUMN message_ids TO messageIds',
      );

      const guard = new GlobalSchemaGuard(dataSource);
      await guard.ensureReady();

      const groupColumns = await columnsOf(dataSource, 'customer_groups');
      const campaignColumns = await columnsOf(dataSource, 'club_sms_campaigns');
      expect(groupColumns.has('is_default')).toBe(true);
      expect(groupColumns.has('isDefault')).toBe(false);
      expect(campaignColumns.has('message_ids')).toBe(true);
      expect(campaignColumns.has('messageIds')).toBe(false);

      const report = getSchemaBootReport();
      expect(report?.renamedColumns.customer_groups).toContain(
        'isDefault ← is_default',
      );
      expect(report?.renamedColumns.club_sms_campaigns).toContain(
        'messageIds ← message_ids',
      );
      expect(isSchemaComplete(report)).toBe(true);
    } finally {
      await dataSource.destroy();
    }
  });

  it('idempotent است: اجرای دوم هیچ چیزی نمی‌سازد', async () => {
    setFlag('true');
    const dataSource = await buildDataSource(true);

    try {
      const guard = new GlobalSchemaGuard(dataSource);
      await guard.ensureReady();
      const first = getSchemaBootReport();

      await guard.ensureReady(); // کش‌شده — همان نتیجه
      const cached = getSchemaBootReport();
      expect(cached).toBe(first);

      // یک instance تازه (یعنی واقعاً دوباره اجرا شود)
      await new GlobalSchemaGuard(dataSource).ensureReady();
      const second = getSchemaBootReport();

      expect(second?.createdTables).toEqual([]);
      expect(second?.addedColumns).toEqual({});
      expect(isSchemaComplete(second)).toBe(true);
    } finally {
      await dataSource.destroy();
    }
  });
});
