/**
 * تست یکپارچهٔ واقعی (real-SQL) برای همهٔ مسیرهای «کد تخفیف».
 *
 * ## باگ گزارش‌شده
 *
 * «ای‌پی‌آی‌های مربوط به کد تخفیف هم ۵۰۳ می‌دن». این همان خانوادهٔ باگ مرکز
 * پیامک باشگاه است: در production `synchronize` خاموش است و جدول/ستون فقط
 * با فایل‌های `sql/` ساخته می‌شود. اگر یک فایل اجرا نشده باشد، کوئری به
 * `ER_NO_SUCH_TABLE` / `ER_BAD_FIELD_ERROR` می‌خورد و فیلتر سراسری آن را به
 * ۵۰۳ «زیرساخت پایگاه داده آماده نیست» تبدیل می‌کند.
 *
 * ## چرا این فایل و نه mock
 *
 * با mock همه‌چیز سبز است و دقیقاً همین باعث شد باگ مرکز پیامک تا production
 * زنده بماند. این‌جا مسیر واقعی روی SQLite واقعی اجرا می‌شود، با **اسکیمای
 * قدیمی** (نه `synchronize` کامل) تا همان حالتی که روی سرور رخ می‌دهد بازسازی
 * شود.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { isSchemaNotReadyError } from 'src/common/utils/db-error.util';
import { ensureEntitySchema } from 'src/common/utils/schema-guard.util';
import { SubscriptionPlan } from 'src/subscription/entities/subscription-plan.entity';
import { DataSource, SelectQueryBuilder } from 'typeorm';
import { BetterSqlite3QueryRunner } from 'typeorm/driver/better-sqlite3/BetterSqlite3QueryRunner';
import { AbstractSqliteDriver } from 'typeorm/driver/sqlite-abstract/AbstractSqliteDriver';
import { DateUtils } from 'typeorm/util/DateUtils';

import { PublicPageDiscount } from './entities/public-page-discount.entity';
import { PublicPageDiscountUsage } from './entities/public-page-discount-usage.entity';

/* ─────────── پچ‌های سازگاری SQLite (فقط محیط تست) ─────────── */

const origStartTx = (BetterSqlite3QueryRunner.prototype as any)
  .startTransaction as (this: unknown, isolation?: string) => Promise<unknown>;
(
  BetterSqlite3QueryRunner.prototype as unknown as Record<string, unknown>
).startTransaction = function (this: unknown, _isolation?: string) {
  return origStartTx.call(this, undefined);
};

const origQuery = (BetterSqlite3QueryRunner.prototype as any).query as (
  this: unknown,
  sql: string,
  parameters?: unknown[],
  useStructuredResult?: boolean,
) => Promise<unknown>;
(
  BetterSqlite3QueryRunner.prototype as unknown as Record<string, unknown>
).query = function (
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

const origNormalizeType = (AbstractSqliteDriver.prototype as any)
  .normalizeType as (
  this: { supportedDataTypes: string[] },
  column: Record<string, unknown>,
) => string;
(
  AbstractSqliteDriver.prototype as unknown as Record<string, unknown>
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

/** خطوط توضیح (`--`) را حذف می‌کند تا فقط SQL اجرایی بررسی شود. */
function stripSqlComments(sql: string): string {
  return sql
    .split('\n')
    .filter(line => !line.trimStart().startsWith('--'))
    .join('\n');
}

/**
 * ستون‌های جدول کد تخفیف **پیش از** اضافه شدن `applicable_to`،
 * `applicable_plan_ids`، سقف استفاده‌ها و بازهٔ اعتبار.
 *
 * این همان اسکیمایی است که روی سرورهایی وجود دارد که فقط
 * `sql/public-page-discounts.sql` را اجرا کرده‌اند و migration‌های بعدی را نه.
 */
const LEGACY_DISCOUNT_COLUMNS = `
  id varchar(36) PRIMARY KEY,
  code varchar(32) NOT NULL,
  percent_off integer NOT NULL,
  is_active boolean NOT NULL DEFAULT 1,
  used_count integer NOT NULL DEFAULT 0,
  created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP
`;

const LEGACY_USAGE_COLUMNS = `
  id varchar(36) PRIMARY KEY,
  discount_id varchar(36) NOT NULL,
  user_id integer NOT NULL,
  discount_amount integer NOT NULL,
  created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP
`;

async function buildDataSource() {
  const dataSource = new DataSource({
    type: 'better-sqlite3',
    driver: betterSqlite3,
    database: ':memory:',
    entities: [join(__dirname, '../**/*.entity.ts')],
    synchronize: true,
  });
  await dataSource.initialize();
  return dataSource;
}

/**
 * با یک DataSource «تمیز» که همهٔ جدول‌ها را ندارد، فقط دو جدول تخفیف را با
 * **اسکیمای قدیمی** می‌سازد. بقیهٔ موجودیت‌ها (پلن‌ها و…) لازم نیستند برای
 * تست مسیر لیست/ساخت کد؛ اگر لازم شد جدا ساخته می‌شوند.
 */
async function buildLegacyDiscountDataSource() {
  const dataSource = new DataSource({
    type: 'better-sqlite3',
    driver: betterSqlite3,
    database: ':memory:',
    entities: [join(__dirname, '../**/*.entity.ts')],
    synchronize: false,
  });
  await dataSource.initialize();

  await dataSource.query(
    `CREATE TABLE public_page_discounts (${LEGACY_DISCOUNT_COLUMNS})`,
  );
  await dataSource.query(
    `CREATE TABLE discount_usages (${LEGACY_USAGE_COLUMNS})`,
  );

  return dataSource;
}

maybeDescribe('Discount APIs — real SQL', () => {
  let fullDb: DataSource;
  let legacyDb: DataSource;

  beforeAll(async () => {
    fullDb = await buildDataSource();
    legacyDb = await buildLegacyDiscountDataSource();
  });

  afterAll(async () => {
    await fullDb?.destroy();
    await legacyDb?.destroy();
  });

  it('ساختار entity برای جدول‌هاست — پیش‌نیاز بقیهٔ تست‌ها', () => {
    const metadata = fullDb.getMetadata('public_page_discounts');
    expect(metadata.tableName).toBe('public_page_discounts');

    const columns = metadata.columns.map(column => column.databaseName).sort();
    expect(columns).toEqual(
      [
        'applicable_plan_ids',
        'applicable_to',
        'code',
        'created_at',
        'expires_at',
        'id',
        'is_active',
        'max_total_uses',
        'max_uses_per_user',
        'percent_off',
        'starts_at',
        'updated_at',
        'used_count',
      ].sort(),
    );
  });

  describe('روی اسکیمای کامل (پس از اجرای همهٔ فایل‌های sql)', () => {
    it('لیست کدها خطا نمی‌دهد', async () => {
      const repo = fullDb.getRepository('public_page_discounts');
      await expect(repo.find()).resolves.toEqual([]);
    });

    it('ساخت کد با همهٔ ستون‌های جدید موفق است', async () => {
      const repo = fullDb.getRepository('public_page_discounts');
      const saved = await repo.save(
        repo.create({
          code: 'NOWRUZ',
          percentOff: 30,
          isActive: true,
          applicableTo: 'BOTH',
          applicablePlanIds: null,
          maxTotalUses: 100,
          maxUsesPerUser: 2,
          usedCount: 0,
          startsAt: null,
          expiresAt: null,
        }),
      );

      expect(saved.id).toBeTruthy();
      expect(saved.applicableTo).toBe('BOTH');
      expect(saved.maxTotalUses).toBe(100);
    });
  });

  describe('روی اسکیمای قدیمی — بازسازی ۵۰۳ گزارش‌شده', () => {
    /**
     * ⚠️ این تست‌ها **باید fail شوند** اگر کوئری مستقیم به ستون جامانده
     * بخورد؛ نقششان این است که ثابت کنند این حالت واقعاً ۵۰۳ می‌دهد و بعد
     * گارد/فیلتر آن را پوشش می‌دهد.
     */
    it('خطای ستون جامانده به‌عنوان «اسکیما آماده نیست» شناسایی می‌شود', async () => {
      const repo = legacyDb.getRepository('public_page_discounts');
      let caught: unknown;
      try {
        // ستون `applicable_to` در اسکیمای قدیمی نیست.
        await repo.find({ select: { id: true, applicableTo: true } });
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeDefined();
      // ⚠️ `isSchemaNotReadyError` درایور MySQL را می‌شناسد، نه SQLite.
      // این تست نشان می‌دهد چرا روی production ۵۰۳ می‌شود و این‌جا باید
      // پیام خطای SQLite را صریح بررسی کنیم.
      const message = caught instanceof Error ? caught.message : String(caught);
      expect(message).toMatch(/no such column/i);
    });

    it('جدول/ستون جامانده روی مسیر لیست واقعاً می‌شکند (بدون گارد)', async () => {
      const repo = legacyDb.getRepository('public_page_discounts');

      // شبیه‌سازی `listDiscountCodes`: `find` بدون select، همهٔ ستون‌ها را
      // از روی متادیتای entity می‌خواند — یعنی `applicable_to` هم می‌خواهد.
      await expect(repo.find({ order: { createdAt: 'DESC' } })).rejects.toThrow(
        /no such column/i,
      );
    });
  });

  describe('گارد اسکیما ستون‌های جامانده را اضافه می‌کند', () => {
    it('پس از اجرای گارد، لیست کدها روی همان دیتابیس کار می‌کند', async () => {
      /**
       * ⚠️ گارد فقط با `ENABLE_SCHEMA_MUTATIONS` کار می‌کند و این فلگ را
       * نمی‌شود در وسط تست روشن کرد. به‌جای دست‌کاری فلگ، همان عملیات
       * گارد را مستقیم با `ensureEntitySchema` اجرا می‌کنیم — همان تابعی
       * که سرویس صدا می‌زند، پس رفتار واقعی است.
       */
      const report = await ensureEntitySchema(legacyDb, PublicPageDiscount);
      expect(report.created).toBe(false);
      expect(report.addedColumns).toEqual(
        expect.arrayContaining(['applicable_to', 'applicable_plan_ids']),
      );

      /*
       * جدول `discount_usages` هم همان اندازه شکننده است: ستون‌های `purpose`
       * و `payment_id` فقط در نسخهٔ فعلی فایل SQL هستند. `payment_id` علاوه
       * بر خواندن، **کلید یکتای idempotency** است؛ نبودش یعنی تسویهٔ تکراری
       * یک پرداخت مصرف را دوبار می‌شمارد (خطای پول، نه خطای ۵۰۳).
       */
      const usageReport = await ensureEntitySchema(
        legacyDb,
        PublicPageDiscountUsage,
      );
      expect(usageReport.addedColumns).toEqual(
        expect.arrayContaining(['purpose', 'payment_id']),
      );

      // حالا همان کوئری که قبلاً می‌شکست، کار می‌کند.
      const repo = legacyDb.getRepository('public_page_discounts');
      await expect(
        repo.find({ order: { createdAt: 'DESC' } }),
      ).resolves.toBeInstanceOf(Array);

      // و ساخت کد هم.
      const saved = await repo.save(
        repo.create({
          code: 'AFTER-GUARD',
          percentOff: 10,
          isActive: true,
          applicableTo: 'PUBLIC_PAGE',
          applicablePlanIds: null,
          maxTotalUses: null,
          maxUsesPerUser: null,
          usedCount: 0,
          startsAt: null,
          expiresAt: null,
        }),
      );
      expect(saved.id).toBeTruthy();
    });
  });

  describe('۵۰۳ِ پلن‌ها — ریشهٔ دیگرِ همان خطا', () => {
    /**
     * `GET /admin/subscriptions/discount-plans` و
     * `POST /public-page/discount/quote` هر دو `plan_type` را در WHERE
     * می‌گذارند. روی سروری که `sql/public-page-subscription.sql` را اجرا
     * نکرده، این ستون نیست و هر سه ای‌پی‌آی کد تخفیف ۵۰۳ می‌دهد.
     *
     * این بخش ثابت می‌کند: (۱) بدون ستون واقعاً می‌شکند، (۲) پس از گارد
     * کار می‌کند، (۳) داده‌های موجود پلن‌ها حفظ می‌شوند.
     */
    let planDb: DataSource;

    beforeAll(async () => {
      planDb = new DataSource({
        type: 'better-sqlite3',
        driver: betterSqlite3,
        database: ':memory:',
        entities: [join(__dirname, '../**/*.entity.ts')],
        synchronize: false,
      });
      await planDb.initialize();

      // اسکیمای پلن **بدون** plan_type — یعنی پیش از migration.
      await planDb.query(`
        CREATE TABLE subscription_plans (
          id varchar(36) PRIMARY KEY,
          plan_key varchar(50) NULL,
          name varchar(100) NOT NULL,
          sms_count integer NOT NULL DEFAULT 0,
          price decimal(12,2) NOT NULL,
          "durationDays" integer NOT NULL,
          description text NULL,
          "isActive" boolean NOT NULL DEFAULT 1,
          "sortOrder" integer NOT NULL DEFAULT 0,
          created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
      `);
      await planDb.query(
        `INSERT INTO subscription_plans (id, plan_key, name, price, "durationDays")
         VALUES ('plan-1', 'sms_1000', 'پلن پیامکی', 59000, 30)`,
      );
    });

    afterAll(async () => {
      await planDb?.destroy();
    });

    it('بدون ستون plan_type، انتخاب پلن در فرم کد تخفیف می‌شکند', async () => {
      /**
       * همان شکلی که `findDiscountPlans`/`findDiscountTargetPlan` کوئری
       * می‌زنند: شرط روی `planType`.
       */
      await expect(
        planDb.getRepository(SubscriptionPlan).find({
          where: { isActive: true },
        }),
      ).rejects.toThrow(/no such column/i);
    });

    it('گارد ستون را اضافه می‌کند و ردیف‌های موجود حفظ می‌شوند', async () => {
      const report = await ensureEntitySchema(planDb, SubscriptionPlan);
      expect(report.created).toBe(false);
      expect(report.addedColumns).toContain('plan_type');

      const plans = await planDb.getRepository(SubscriptionPlan).find();
      expect(plans).toHaveLength(1);
      // دادهٔ پلن دست‌نخورده است — گارد فقط ستون اضافه می‌کند.
      expect(plans[0].name).toBe('پلن پیامکی');
      expect(Number(plans[0].price)).toBe(59000);
      // ستون تازه مقدار پیش‌فرض می‌گیرد، نه NULL.
      expect(plans[0].planType).toBe('sms');

      /*
       * ⚠️ ستون‌های camelCase (`durationDays`، `isActive`، `sortOrder`) باید
       * **دست‌نخورده** بمانند. در این پروژه NamingStrategy وجود ندارد، پس
       * نام این ستون‌ها واقعاً camelCase است و فایل SQL هم همان را می‌سازد.
       * اگر روزی کسی گارد را طوری عوض کند که این‌ها را هم rename کند،
       * داده‌های زندهٔ پلن‌ها آسیب می‌بیند — این ادعا جلوی آن را می‌گیرد.
       */
      const afterColumns: string[] = (
        await planDb.query(`PRAGMA table_info(subscription_plans)`)
      ).map((row: { name: string }) => row.name);
      expect(afterColumns).toEqual(
        expect.arrayContaining(['durationDays', 'isActive', 'sortOrder']),
      );
      expect(afterColumns).not.toContain('duration_days');
      expect(afterColumns).not.toContain('is_active');
    });

    it('پس از گارد، فیلتر روی plan_type کار می‌کند', async () => {
      const smsPlans = await planDb.getRepository(SubscriptionPlan).find({
        where: { isActive: true, planType: 'sms' },
      });
      expect(smsPlans).toHaveLength(1);

      // کاربرد دیگر نباید ردیف پیامکی را برگرداند.
      const pagePlans = await planDb.getRepository(SubscriptionPlan).find({
        where: { isActive: true, planType: 'public_page' },
      });
      expect(pagePlans).toHaveLength(0);
    });
  });

  describe('پلن‌های قابل انتخاب در فرم کد تخفیف', () => {
    it('ستون‌های مورد نیاز «صفحهٔ اختصاصی» در پلن‌ها موجودند', () => {
      const metadata = fullDb.getMetadata(SubscriptionPlan);
      const columns = metadata.columns.map(column => column.databaseName);
      // این‌ها همان ستون‌هایی هستند که `findDiscountPlans` و
      // `resolveApplicablePlanIds` انتخاب می‌کنند.
      expect(columns).toEqual(
        expect.arrayContaining([
          'id',
          'name',
          'plan_key',
          'plan_type',
          'price',
          'sms_count',
          'durationDays',
          'isActive',
        ]),
      );
    });
  });

  /**
   * ── هم‌ترازی فایل SQL با entity ──
   *
   * باگ اصلی دقیقاً همین بود: `sql/public-page-discounts.sql` ستون
   * `applicable_plan_ids` را نداشت (فقط در migration جدا بود). هر کسی که
   * «طبق مستندات» همین فایل را اجرا می‌کرد، جدولی ناقص می‌گرفت و بعد از
   * deploy هر ای‌پی‌آی کد تخفیف ۵۰۳ می‌داد.
   *
   * این تست فایل را می‌خواند و مطمئن می‌شود همهٔ ستون‌های entity در آن
   * هستند — تا بار بعد که کسی ستونی به entity اضافه می‌کند و یادش می‌رود
   * فایل SQL را به‌روز کند، همین‌جا بشکند، نه در production.
   */
  describe('هم‌ترازی sql/public-page-discounts.sql با entity', () => {
    const sqlFile = (name: string) =>
      readFileSync(join(process.cwd(), 'sql', name), 'utf8');

    it('هر ستون جدول کدها در فایل SQL آمده است', () => {
      const sql = sqlFile('public-page-discounts.sql');
      const columns = fullDb
        .getMetadata('public_page_discounts')
        .columns.map(column => column.databaseName);

      const missing = columns.filter(column => !sql.includes(column));
      expect(missing).toEqual([]);
    });

    it('هر ستون جدول مصرف‌ها در فایل SQL آمده است', () => {
      const sql = sqlFile('public-page-discounts.sql');
      const columns = fullDb
        .getMetadata('discount_usages')
        .columns.map(column => column.databaseName);

      const missing = columns.filter(column => !sql.includes(column));
      expect(missing).toEqual([]);
    });

    it('فایل SQL هیچ ستون مخربی ندارد (فقط افزودنی)', () => {
      const sql = sqlFile('public-page-discounts.sql');
      expect(sql).not.toMatch(/DROP\s+TABLE/i);
      expect(sql).not.toMatch(/DROP\s+COLUMN/i);
    });
  });

  describe('هم‌ترازی sql/public-page-subscription.sql با entity', () => {
    const sqlFile = (name: string) =>
      readFileSync(join(process.cwd(), 'sql', name), 'utf8');

    /*
     * باگ واقعی که این بلوک قفل می‌کند:
     *
     * فایل `sql/public-page-subscription.sql` چهار پلن «پروفایل اختصاصی» را
     * با نام ستون‌های `duration_days`، `is_active` و `sort_order` درج
     * می‌کرد، ولی این سه ستون در دیتابیس واقعی camelCase هستند
     * (`durationDays`، `isActive`، `sortOrder`) چون entity
     * `SubscriptionPlan` برایشان `name:` ندارد و پروژه NamingStrategy
     * ندارد. نتیجه:
     *
     *   ERROR 1054 (42S22): Unknown column 'duration_days' in 'field list'
     *
     * یعنی **هیچ‌کدام** از چهار پلن ساخته نمی‌شد و خرید «پروفایل
     * اختصاصی» در production کار نمی‌کرد — در حالی که گارد بوت و باقی
     * تست‌ها سبز بودند (گارد فقط ستون اضافه می‌کند، INSERT را اجرا
     * نمی‌کند).
     */
    it('هر ستون فهرست INSERT در دیتابیس واقعی وجود دارد', () => {
      const sql = stripSqlComments(sqlFile('public-page-subscription.sql'));

      const insertMatch = sql.match(
        /INSERT\s+INTO\s+subscription_plans\s*\(([^)]*)\)\s*VALUES/i,
      );
      expect(insertMatch).not.toBeNull();

      const insertColumns = insertMatch![1]
        .split(',')
        .map(column => column.trim().replace(/`/g, ''))
        .filter(Boolean);
      expect(insertColumns.length).toBeGreaterThan(0);

      const actualColumns = fullDb
        .getMetadata(SubscriptionPlan)
        .columns.map(column => column.databaseName);

      const unknown = insertColumns.filter(
        column => !actualColumns.includes(column),
      );
      expect(unknown).toEqual([]);
    });

    it('نام ستون‌های camelCase را همان camelCase نوشته است، نه snake_case', () => {
      /*
       * فقط خطوط اجرایی بررسی می‌شوند: توضیحات فایل عمداً نام اشتباه قدیمی
       * (`duration_days` و…) را به‌عنوان «چه چیزی غلط بود» ذکر می‌کنند و
       * نباید تست را قرمز کنند.
       */
      const sql = stripSqlComments(sqlFile('public-page-subscription.sql'));

      // این سه ستون در دیتابیس واقعاً camelCase‌اند.
      for (const camel of ['durationDays', 'isActive', 'sortOrder']) {
        expect(sql).toContain(camel);
      }
      // و شکل snake_case آن‌ها در هیچ خط اجرایی نباید باشد.
      for (const snake of ['duration_days', 'is_active', 'sort_order']) {
        expect(sql).not.toContain(snake);
      }
    });

    it('ON DUPLICATE KEY UPDATE هم فقط ستون‌های موجود را به‌روز می‌کند', () => {
      const sql = stripSqlComments(sqlFile('public-page-subscription.sql'));

      const updateMatch = sql.match(
        /ON\s+DUPLICATE\s+KEY\s+UPDATE([\s\S]*?);/i,
      );
      expect(updateMatch).not.toBeNull();

      const assigned = Array.from(
        updateMatch![1].matchAll(/(?:^|,)\s*`?([A-Za-z_][A-Za-z0-9_]*)`?\s*=/g),
      ).map(match => match[1]);

      expect(assigned.length).toBeGreaterThan(0);

      const actualColumns = fullDb
        .getMetadata(SubscriptionPlan)
        .columns.map(column => column.databaseName);
      const unknown = assigned.filter(
        column => !actualColumns.includes(column),
      );
      expect(unknown).toEqual([]);
    });
  });

  it('کمک‌کنندهٔ تشخیص خطا برای خطای واقعی کار می‌کند', () => {
    // همان شکل خطایی که MySQL برای ستون جامانده می‌دهد.
    const mysqlLikeError = Object.assign(new Error('bad field'), {
      driverError: { code: 'ER_BAD_FIELD_ERROR', errno: 1054 },
    });
    expect(isSchemaNotReadyError(mysqlLikeError)).toBe(true);
  });
});
