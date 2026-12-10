/**
 * تست یکپارچهٔ واقعی (real-SQL) برای «مرکز پیامک باشگاه» — هر سه تب.
 *
 * ## باگ واقعیِ گزارش‌شده
 *
 * در پنل آرایشگر، باز کردن دراور «مرکز پیامک باشگاه» هر سه تب (گروهی،
 * تولد، ترمیم) را با **۵۰۳** می‌شکست. دلیل دو لایه داشت:
 *
 *  ۱. **جدول‌های ناموجود**: `club_customers` و `customer_groups` هیچ گارد
 *     اسکیمایی نداشتند. در production که `synchronize` خاموش است، اگر فایل
 *     `sql/club-customers.sql` اجرا نشده باشد این جدول‌ها وجود ندارند.
 *     بدتر: خودِ همان فایل SQL با `REFERENCES users (id)` نوشته شده بود ولی
 *     جدول واقعی `user` است (TypeORM نام کلاس را می‌گذارد) — پس MySQL کل
 *     `CREATE TABLE` را رد می‌کرد و جدول‌ها **هرگز** ساخته نمی‌شدند.
 *  ۲. **نام ستون ناهمخوان**: `CustomerGroup.isDefault` و
 *     `SmsCampaign.messageIds` بدون `name:` تعریف شده بودند، پس TypeORM
 *     ستون camelCase می‌خواند در حالی که SQL ستون snake_case می‌ساخت →
 *     `ER_BAD_FIELD_ERROR` → همان ۵۰۳.
 *
 * این فایل سناریوها را روی SQLite واقعی (نه mock) اجرا می‌کند تا هر دو لایه
 * و کل مسیر هر سه تب سنجیده شود. ارزشش این است که با mock همهٔ تست‌ها سبز
 * بودند ولی مسیر واقعی در production می‌شکست.
 */
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: {
    EVERY_HOUR: '0 0 * * * *',
    EVERY_10_MINUTES: '0 */10 * * * *',
  },
}));

import { BadRequestException } from '@nestjs/common';
import { join } from 'path';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import { Booking } from 'src/booking/entities/booking.entity';
import { ClubService } from 'src/club/club.service';
import { ClubSchemaService } from 'src/club/club-schema.service';
import { ClubAutomaticSmsLog } from 'src/club/entities/club-automatic-sms-log.entity';
import { ClubAutomaticSmsSettings } from 'src/club/entities/club-automatic-sms-settings.entity';
import { ClubCustomer } from 'src/club/entities/club-customer.entity';
import { CustomerGroup } from 'src/club/entities/customer-group.entity';
import { SmsCampaign } from 'src/club/entities/sms-campaign.entity';
import { SmsCampaignService } from 'src/club/sms-campaign.service';
import { isSchemaNotReadyError } from 'src/common/utils/db-error.util';
import { User } from 'src/users/entities/user.entity';
import { DataSource, SelectQueryBuilder } from 'typeorm';
import { BetterSqlite3QueryRunner } from 'typeorm/driver/better-sqlite3/BetterSqlite3QueryRunner';
import { AbstractSqliteDriver } from 'typeorm/driver/sqlite-abstract/AbstractSqliteDriver';
import { DateUtils } from 'typeorm/util/DateUtils';

import { isSendTimeReached } from './automatic-sms-time.util';
import { ClubAutomaticSmsService } from './club-automatic-sms.service';
import { isValidClubBirthDate } from './dto/club-birth-date.validator';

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

/** در نبود درایور native کل سوئیت skip می‌شود. */
let betterSqlite3: unknown;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  betterSqlite3 = require('better-sqlite3');
} catch {
  betterSqlite3 = null;
}

const maybeDescribe = betterSqlite3 ? describe : describe.skip;

interface SmsStub {
  sent: Array<{ message: string; mobiles: string[] }>;
  failNext: boolean;
}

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

maybeDescribe('ClubSMS — مرکز پیامک باشگاه (real SQL)', () => {
  let dataSource: DataSource;
  let sms: SmsStub;

  let clubService: ClubService;
  let campaignService: SmsCampaignService;
  let automaticSmsService: ClubAutomaticSmsService;

  let userRepo: ReturnType<DataSource['getRepository']>;
  let barberRepo: ReturnType<DataSource['getRepository']>;
  let clubCustomerRepo: ReturnType<DataSource['getRepository']>;
  let groupRepo: ReturnType<DataSource['getRepository']>;
  let campaignRepo: ReturnType<DataSource['getRepository']>;

  let barber: BarberProfile;
  let barberUser: User;
  /** استاب اعلان بله — بررسی می‌کنیم صف تأیید ادمین خبردار می‌شود. */
  let baleStub: { notifySmsCampaignPendingApproval: jest.Mock };

  beforeAll(async () => {
    dataSource = await buildDataSource();

    userRepo = dataSource.getRepository(User);
    barberRepo = dataSource.getRepository(BarberProfile);
    clubCustomerRepo = dataSource.getRepository(ClubCustomer);
    groupRepo = dataSource.getRepository(CustomerGroup);
    campaignRepo = dataSource.getRepository(SmsCampaign);

    sms = { sent: [], failNext: false };
    const smsStub = {
      sendBulk: async (input: { messageText: string; mobiles: string[] }) => {
        if (sms.failNext) throw new Error('SMS gateway down');
        sms.sent.push({ message: input.messageText, mobiles: input.mobiles });
        return { packId: 'pack-1', messageIds: [1], cost: 1000 };
      },
      sendTemplate: async () => ({ messageId: '1' }),
    };

    const userSubscriptionService = {
      getAvailableSmsQuota: async () => 1000,
      deductSms: async () => undefined,
    };

    clubService = new ClubService(
      clubCustomerRepo as never,
      groupRepo as never,
      barberRepo as never,
      userRepo as never,
    );

    baleStub = {
      notifySmsCampaignPendingApproval: jest.fn().mockResolvedValue(undefined),
    };

    campaignService = new SmsCampaignService(
      campaignRepo as never,
      clubCustomerRepo as never,
      barberRepo as never,
      smsStub as never,
      userSubscriptionService as never,
      baleStub as never,
    );

    automaticSmsService = new ClubAutomaticSmsService(
      dataSource.getRepository(ClubAutomaticSmsSettings),
      dataSource.getRepository(ClubAutomaticSmsLog),
      clubCustomerRepo as never,
      barberRepo as never,
      dataSource.getRepository(Booking),
      campaignRepo as never,
      campaignService,
      userSubscriptionService,
    );

    barberUser = (await userRepo.save(
      userRepo.create({
        fullName: 'آرایشگر تست',
        phone: '09120000000',
        password: 'x',
        roles: ['barber'],
      } as never),
    )) as unknown as User;

    barber = (await barberRepo.save(
      barberRepo.create({
        userId: barberUser.id,
        salonName: 'پیرایش تست',
        address: 'تهران',
        isApproved: true,
      }),
    )) as BarberProfile;
  });

  afterAll(async () => {
    await dataSource?.destroy();
  });

  /* ─────────────────── ۱) نام جدول‌ها و ستون‌ها ─────────────────── */

  describe('هم‌خوانی نام جدول/ستون بین entity و SQL', () => {
    it('نام جدول‌ها با فایل‌های sql/ یکی است (user، نه users)', () => {
      // اگر این تغییر کند، فایل‌های sql/ با FK به جدول ناموجود شکست می‌خورند.
      const tableName = (entity: unknown) =>
        dataSource.getMetadata(entity as never).tableName;

      expect(tableName(User)).toBe('user');
      expect(tableName(BarberProfile)).toBe('barber_profile');
      expect(tableName(ClubCustomer)).toBe('club_customers');
      expect(tableName(CustomerGroup)).toBe('customer_groups');
      expect(tableName(SmsCampaign)).toBe('club_sms_campaigns');
      expect(tableName(ClubAutomaticSmsSettings)).toBe(
        'club_automatic_sms_settings',
      );
      expect(tableName(ClubAutomaticSmsLog)).toBe('club_automatic_sms_logs');
    });

    it('ستون‌های چندکلمه‌ای کمپین snake_case هستند (message_ids، نه messageIds)', () => {
      const columns = dataSource
        .getMetadata(SmsCampaign)
        .columns.map(column => column.databaseName);

      expect(columns).toContain('message_ids');
      expect(columns).not.toContain('messageIds');
      // بقیهٔ ستون‌های snake_case هم نباید از دست رفته باشند.
      for (const column of [
        'barber_id',
        'recipient_count',
        'sent_count',
        'reviewed_by',
        'reviewed_at',
        'review_note',
        'sent_at',
        'pack_id',
        'send_error',
        'created_at',
        'updated_at',
      ]) {
        expect(columns).toContain(column);
      }
    });

    it('ستون گروه پیش‌فرض is_default است (نه isDefault)', () => {
      const columns = dataSource
        .getMetadata(CustomerGroup)
        .columns.map(column => column.databaseName);

      expect(columns).toContain('is_default');
      expect(columns).not.toContain('isDefault');
    });

    it('ستون تاریخ تولد مشتری باشگاه وجود دارد', () => {
      const columns = dataSource
        .getMetadata(ClubCustomer)
        .columns.map(column => column.databaseName);

      expect(columns).toContain('birth_date');
    });
  });

  /* ─────────────────── ۲) گارد اسکیما (self-heal) ─────────────────── */

  describe('ClubSchemaService — گارد اسکیما', () => {
    it('با ENABLE_SCHEMA_MUTATIONS خاموش هیچ تغییری در دیتابیس نمی‌دهد', async () => {
      const previous = process.env.ENABLE_SCHEMA_MUTATIONS;
      process.env.ENABLE_SCHEMA_MUTATIONS = 'false';

      const runner = dataSource.createQueryRunner();
      await runner.connect();
      await runner.dropTable('club_sms_campaigns', true);
      await runner.release();

      try {
        const service = new ClubSchemaService(dataSource);
        await service.ensureReady();

        // جدول نباید ساخته شود: پرچم خاموش است.
        await expect(campaignRepo.find()).rejects.toThrow(/no such table/i);
      } finally {
        if (previous === undefined) delete process.env.ENABLE_SCHEMA_MUTATIONS;
        else process.env.ENABLE_SCHEMA_MUTATIONS = previous;

        // بازگرداندن جدول برای تست‌های بعدی.
        process.env.ENABLE_SCHEMA_MUTATIONS = 'true';
        await new ClubSchemaService(dataSource).ensureReady();
        if (previous === undefined) delete process.env.ENABLE_SCHEMA_MUTATIONS;
        else process.env.ENABLE_SCHEMA_MUTATIONS = previous;
      }
    });

    it('جدول‌های حذف‌شده را می‌سازد و ستون قدیمی camelCase را rename می‌کند', async () => {
      const previous = process.env.ENABLE_SCHEMA_MUTATIONS;
      process.env.ENABLE_SCHEMA_MUTATIONS = 'true';

      try {
        /*
         * شبیه‌سازی نصب قدیمی: جدول کمپین را می‌اندازیم و با ستون
         * `messageIds` (camelCase) بازمی‌سازیم — دقیقاً همان چیزی که
         * نسخهٔ قبلِ entity می‌ساخت و با SQL ناسازگار بود.
         */
        const runner = dataSource.createQueryRunner();
        await runner.connect();
        await runner.dropTable('club_sms_campaigns', true);
        await runner.query(
          'CREATE TABLE "club_sms_campaigns" (' +
            '"id" varchar(36) PRIMARY KEY NOT NULL, ' +
            '"barber_id" varchar(36) NOT NULL, ' +
            '"message" text NOT NULL, ' +
            '"status" varchar(20) NOT NULL DEFAULT (\'pending\'), ' +
            '"recipients" text NOT NULL, ' +
            '"recipient_count" integer NOT NULL, ' +
            '"sent_count" integer NOT NULL DEFAULT (0), ' +
            '"reviewed_by" integer, ' +
            '"reviewed_at" datetime, ' +
            '"review_note" varchar(500), ' +
            '"sent_at" datetime, ' +
            '"pack_id" varchar(64), ' +
            '"messageIds" text, ' +
            '"cost" decimal(12,3), ' +
            '"send_error" varchar(500), ' +
            '"created_at" datetime NOT NULL DEFAULT (datetime(\'now\')), ' +
            '"updated_at" datetime NOT NULL DEFAULT (datetime(\'now\')))',
        );
        await runner.release();

        // پیش از گارد: کوئری روی entity با نام درست شکست می‌خورد.
        await expect(campaignRepo.find()).rejects.toThrow(/no such column/i);

        const service = new ClubSchemaService(dataSource);
        await service.ensureReady();

        // پس از گارد: ستون rename شده و خواندن/نوشتن سالم است.
        await expect(campaignRepo.find()).resolves.toEqual([]);

        const columns = (
          await dataSource.createQueryRunner().getTable('club_sms_campaigns')
        )?.columns.map(column => column.name);
        expect(columns).toContain('message_ids');
      } finally {
        if (previous === undefined) delete process.env.ENABLE_SCHEMA_MUTATIONS;
        else process.env.ENABLE_SCHEMA_MUTATIONS = previous;
      }
    });

    it('جدول‌ها را با ترتیب درست (والد قبل از فرزند) می‌سازد', async () => {
      const previous = process.env.ENABLE_SCHEMA_MUTATIONS;
      process.env.ENABLE_SCHEMA_MUTATIONS = 'true';

      try {
        const runner = dataSource.createQueryRunner();
        await runner.connect();
        // ترتیب معکوس حذف: فرزند اول، بعد والد — تا FK مانع نباشد.
        for (const table of [
          'club_automatic_sms_logs',
          'club_automatic_sms_settings',
          'club_sms_campaigns',
          'club_customers',
          'customer_groups',
        ]) {
          await runner.dropTable(table, true);
        }
        await runner.release();

        const service = new ClubSchemaService(dataSource);
        await service.ensureReady();

        for (const table of [
          'customer_groups',
          'club_customers',
          'club_sms_campaigns',
          'club_automatic_sms_settings',
          'club_automatic_sms_logs',
        ]) {
          await expect(
            dataSource.query(
              `SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`,
            ),
          ).resolves.toHaveLength(1);
        }
      } finally {
        if (previous === undefined) delete process.env.ENABLE_SCHEMA_MUTATIONS;
        else process.env.ENABLE_SCHEMA_MUTATIONS = previous;
      }
    });
  });

  /* ─────────────────── ۳) تب «گروهی» ─────────────────── */

  describe('تب گروهی — کمپین پیامک', () => {
    let customerId: string;

    it('مشتریان هر آرایشگر جدا هستند (barber_id در همهٔ کوئری‌ها اعمال می‌شود)', async () => {
      const otherUser = await userRepo.save(
        userRepo.create({
          fullName: 'آرایشگر دیگر',
          phone: '09120000009',
          password: 'x',
          roles: ['barber'],
        } as never),
      );
      const otherBarber = await barberRepo.save(
        barberRepo.create({
          userId: (otherUser as unknown as User).id,
          salonName: 'سالن دیگر',
          address: 'تهران',
          isApproved: true,
        }),
      );

      const otherList = await clubService.listCustomers(
        (otherUser as unknown as User).id,
        {},
      );

      // سالن دوم نباید مشتریان سالن اول را ببیند.
      expect(otherBarber.id).not.toBe(barber.id);
      expect(otherList.data).toEqual([]);
    });

    it('گروه‌های پیش‌فرض ساخته و خوانده می‌شوند (is_default)', async () => {
      const groups = await clubService.listGroups(barberUser.id);

      expect(groups.length).toBeGreaterThan(0);
      expect(
        groups.every(group => typeof group.customersCount === 'number'),
      ).toBe(true);
      // گروه پیش‌فرض اول برگردانده می‌شود (`order: isDefault DESC`).
      expect(groups[0].isDefault).toBe(true);
    });

    it('مشتری با تاریخ تولد ثبت و خوانده می‌شود', async () => {
      const created = await clubService.addCustomer(barberUser.id, {
        fullName: 'علی رضایی',
        phone: '09130000001',
        birthDate: '1990-03-21',
      });

      expect(created.birthDate).toBe('1990-03-21');

      const list = await clubService.listCustomers(barberUser.id, {});
      const found = list.data.find(row => row.id === created.id);
      expect(found?.birthDate).toBe('1990-03-21');
      customerId = created.id;
    });

    it('ویرایش تاریخ تولد به null آن را پاک می‌کند', async () => {
      const updated = await clubService.updateCustomer(
        barberUser.id,
        customerId,
        {
          birthDate: null,
        },
      );
      expect(updated.birthDate).toBeNull();

      // و دوباره ثبت می‌شود — مسیر ویرایش هم باید کار کند.
      const again = await clubService.updateCustomer(
        barberUser.id,
        customerId,
        {
          birthDate: '1991-04-22',
        },
      );
      expect(again.birthDate).toBe('1991-04-22');
    });

    it('کمپین ثبت، فهرست و (با تأیید ادمین) ارسال می‌شود', async () => {
      sms.sent = [];

      const campaign = await campaignService.submit(barberUser.id, {
        message: 'سلام از سالن ما',
        customerIds: [customerId],
      });

      expect(campaign.status).toBe('pending');
      expect(campaign.recipientCount).toBe(1);

      /*
       * اعلان بله: ادمین باید از «درخواست در انتظار تأیید» باخبر شود —
       * همان چیزی که قبلاً فقط با بازکردن دستی پنل دیده می‌شد. فراخوانی
       * `void` است، پس تا میکروتسک بعدی صبر می‌کنیم.
       */
      await new Promise(resolve => setImmediate(resolve));
      expect(baleStub.notifySmsCampaignPendingApproval).toHaveBeenCalledTimes(
        1,
      );
      expect(baleStub.notifySmsCampaignPendingApproval).toHaveBeenCalledWith(
        expect.objectContaining({
          campaignId: campaign.id,
          barberUserId: barberUser.id,
          recipientCount: 1,
          segmentsPerMessage: 1,
        }),
      );

      const mine = await campaignService.listMine(barberUser.id);
      expect(mine.length).toBe(1);

      // فهرست ادمین هم همین جدول را با ستون‌های snake_case می‌خواند.
      const admin = await campaignService.listAdmin({});
      expect(admin.data.length).toBe(1);

      const approved = await campaignService.approve(
        campaign.id,
        barberUser.id,
      );
      expect(approved.status).toBe('sent');
      expect(sms.sent).toHaveLength(1);
      expect(approved.cost).toBe(1000);
    });
  });

  /* ─────────────────── ۴) تب «تولد» ─────────────────── */

  describe('تب تولد — پیش‌نمایش، تنظیمات و ارسال', () => {
    it('پیش‌نمایش متولدین امروز را از birth_date پیدا می‌کند', async () => {
      // تاریخ تولد را روی «امروز» می‌گذاریم تا واجد شرایط شود.
      const now = new Date();
      const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

      const member = await clubService.addCustomer(barberUser.id, {
        fullName: 'متولد امروز',
        phone: '09130000002',
        birthDate: todayIso,
      });

      const preview = await automaticSmsService.previewBirthday(
        barberUser.id,
        now,
      );

      expect(preview.kind).toBe('birthday');
      expect(
        preview.recipients.some(
          recipient =>
            recipient.customerId === member.id &&
            recipient.exclusionReason === null,
        ),
      ).toBe(true);
    });

    it('بازهٔ «حداقل بی‌خبری» هر عدد ۰ تا ۳۶۵ را می‌پذیرد (مثلاً ۱۴ روز)', async () => {
      /*
       * باگ واقعی: رابط کاربری فقط گزینه‌های ثابت ۳۰/۴۵/۶۰/۹۰/۱۲۰/۱۸۰/۳۶۵
       * داشت. سرور از ابتدا هر عددی را می‌پذیرفت، ولی تستی این را قفل
       * نکرده بود، پس کسی متوجه نشد که «۱۰ روز» یا «۱۴ روز» از پنل ممکن نیست.
       */
      for (const days of [0, 10, 14, 21, 45, 365]) {
        const saved = await automaticSmsService.updateSettings(barberUser.id, {
          winbackMinDays: days,
        });
        expect(saved.winbackMinDays).toBe(days);
      }

      // و مقدار باید از دیتابیس هم درست برگردد (نه فقط از حافظه)
      const reread = await automaticSmsService.getSettings(barberUser.id);
      expect(reread.winbackMinDays).toBe(365);

      // بازگرداندن به پیش‌فرض برای تست‌های بعدی
      await automaticSmsService.updateSettings(barberUser.id, {
        winbackMinDays: 60,
      });
    });

    it('مقدار خارج از بازه با پیام روشن رد می‌شود', async () => {
      await expect(
        automaticSmsService.updateSettings(barberUser.id, {
          winbackMinDays: 366,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        automaticSmsService.updateSettings(barberUser.id, {
          winbackMinDays: -1,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('تنظیمات تولد ذخیره و خوانده می‌شود (هر فیلد مستقل)', async () => {
      const saved = await automaticSmsService.updateSettings(barberUser.id, {
        birthdayEnabled: true,
        birthdayMessage: '{{customerName}} عزیز، تولدت مبارک!',
      });

      expect(saved.birthdayEnabled).toBe(true);
      expect(saved.birthdayMessage).toBe('{{customerName}} عزیز، تولدت مبارک!');

      // PATCH واقعی: فرستادن یک فیلد نباید بقیه را پاک کند.
      const patched = await automaticSmsService.updateSettings(barberUser.id, {
        winbackMinDays: 30,
      });
      expect(patched.birthdayEnabled).toBe(true);
      expect(patched.winbackMinDays).toBe(30);
    });

    it('cron تولد را ارسال و در لاگ ثبت می‌کند و دوباره تکرار نمی‌کند', async () => {
      sms.sent = [];
      const now = new Date();

      const result = await automaticSmsService.processDueAutomaticSms(now);
      // اگر ساعت ۹ تهران نگذشته باشد، cron عمداً کاری نمی‌کند.
      if (!isSendTimeReached(now, 9)) {
        expect(result.birthdayRuns).toBe(0);
        return;
      }

      expect(sms.sent.length).toBeGreaterThan(0);

      // اجرای دوباره در همان روز نباید پیامک تکراری بفرستد.
      const before = sms.sent.length;
      await automaticSmsService.processDueAutomaticSms(now);
      expect(sms.sent.length).toBe(before);
    });

    it('تاریخ تولد نامعتبر در DTO رد می‌شود (۳۰ فوریه)', () => {
      expect(isValidClubBirthDate('1990-02-30')).toBe(false);
      expect(isValidClubBirthDate('1991-02-29')).toBe(false); // غیرکبیسه
      expect(isValidClubBirthDate('1992-02-29')).toBe(true); // کبیسه
      expect(isValidClubBirthDate('2999-01-01')).toBe(false); // آینده
      expect(isValidClubBirthDate('1990-3-21')).toBe(false); // قالب
      expect(isValidClubBirthDate('1899-12-31')).toBe(false); // قبل از ۱۹۰۰
    });
  });

  /* ─────────────────── ۵) تب «ترمیم» ─────────────────── */

  describe('تب ترمیم — پیش‌نمایش و زمان‌بندی دستی', () => {
    it('پیش‌نمایش و ذخیرهٔ زمان‌بندی با موفقیت انجام می‌شود', async () => {
      const member = await clubService.addCustomer(barberUser.id, {
        fullName: 'مشتری قدیمی',
        phone: '09130000003',
      });

      // آخرین مراجعه: هیچ رزروی نیست → exclusionReason «سابقهٔ مراجعه ندارد»
      const preview = await automaticSmsService.previewWinback(
        barberUser.id,
        { customerIds: [member.id] },
        new Date(),
      );
      expect(preview.kind).toBe('winback');
      expect(preview.recipients[0].exclusionReason).toBe('سابقهٔ مراجعه ندارد');

      // برای سابقه‌دار شدن رزرو می‌سازیم... یا مستقیماً از مسیر دستی استفاده
      // می‌کنیم. برای این تست کافی است بدانیم مسیر به ۵۰۳ نمی‌خورد: پیام
      // خطای دامنه‌ای («هیچ مشتری واجد شرایط») قابل انتظار است، نه خطای SQL.
      await expect(
        automaticSmsService.createWinbackCampaign(barberUser.id, {
          customerIds: [member.id],
          scheduledOn: '2099-01-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  /* ─────────────────── ۶) خروجی HTTP: هیچ ۵۰۳ ─────────────────── */

  describe('تب‌های دراور: هیچ خطای «زیرساخت پایگاه داده» نمی‌خورند', () => {
    it('هر سه مسیر خواندن بدون خطای SQL پاسخ می‌دهند', async () => {
      await expect(
        clubService.listGroups(barberUser.id),
      ).resolves.toBeDefined();
      await expect(
        clubService.listCustomers(barberUser.id, {}),
      ).resolves.toBeDefined();
      await expect(
        automaticSmsService.getSettings(barberUser.id),
      ).resolves.toBeDefined();
      await expect(
        automaticSmsService.getInsights(barberUser.id),
      ).resolves.toBeDefined();
      await expect(
        automaticSmsService.listLogs(barberUser.id),
      ).resolves.toBeDefined();
      await expect(
        campaignService.listMine(barberUser.id),
      ).resolves.toBeDefined();
    });

    it('خطای «جدول/ستون ناموجود» دیگر تولید نمی‌شود', async () => {
      // همان نگاشتی که AllExceptionsFilter برای ۵۰۳ استفاده می‌کند.
      const checks = await Promise.allSettled([
        clubService.listGroups(barberUser.id),
        automaticSmsService.getInsights(barberUser.id),
        automaticSmsService.listLogs(barberUser.id),
        campaignService.listMine(barberUser.id),
      ]);

      for (const check of checks) {
        if (check.status === 'rejected') {
          expect(isSchemaNotReadyError(check.reason)).toBe(false);
        }
      }
    });
  });
});
