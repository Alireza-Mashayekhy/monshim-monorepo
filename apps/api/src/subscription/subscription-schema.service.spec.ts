/**
 * تست‌های گارد اسکیمای دفتر مصرف پیامک (`sms_usages`).
 *
 * چرا این گارد حیاتی است؟ تنها نقطهٔ نوشتن در کل محصول، «کسر سهمیهٔ پیامک»
 * هنگام ثبت رزرو دستی است (`deductSms` فقط از `POST /bookings/manual` با پلن
 * پیامکی صدا زده می‌شود). اگر جدول `sms_usages` در production نباشد (این جدول
 * هیچ فایل DDL الزامی و هیچ گارد قبلی نداشت)، همان مسیر با ۵۰۰/۵۰۳ شکست
 * می‌خورد و تراکنشِ کل رزرو رول‌بک می‌شود؛ در حالی که خرید پلن، نمایش اعتبار و
 * مسیر لینک بیعانه همه سالم می‌مانند — دقیقاً نشانهٔ تیکتِ «خطای ۵۰۰ در ثبت
 * رزرو دستی با پلن پیامکی».
 */
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: { EVERY_HOUR: '0 0 * * * *' },
}));

import { readFileSync } from 'fs';
import { join } from 'path';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import { ensureEntitySchema } from 'src/common/utils/schema-guard.util';
import { DataSource } from 'typeorm';

import { SubscriptionSchemaService } from './subscription-schema.service';

jest.mock('src/common/config/runtime-flags', () => ({
  isRuntimeFlagEnabled: jest.fn().mockReturnValue(true),
}));

jest.mock('src/common/utils/schema-guard.util', () => ({
  ensureEntitySchema: jest.fn().mockResolvedValue({
    table: 'sms_usages',
    created: false,
    addedColumns: [],
    warnings: [],
  }),
}));

const SMS_USAGE_DDL_FILE = 'sql/sms-usage-ledger.sql';

/** ستون‌های entity `SmsUsage` — با خود entity هم‌تراز نگه داشته می‌شود. */
const SMS_USAGE_COLUMNS = [
  'id',
  'user_id',
  'user_subscription_id',
  'count',
  'reason',
  'created_at',
] as const;

describe('SubscriptionSchemaService (sms_usages guard)', () => {
  beforeEach(() => {
    logger.log.mockClear();
    logger.warn.mockClear();
    logger.error.mockClear();
    (ensureEntitySchema as jest.Mock).mockClear();
    (ensureEntitySchema as jest.Mock).mockResolvedValue({
      table: 'sms_usages',
      created: false,
      addedColumns: [],
      warnings: [],
    });
    (isRuntimeFlagEnabled as jest.Mock).mockReturnValue(true);
  });

  /** لاگرِ سرویس با spy — تا بشود ادعاهای لاگ را سنجید. */
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  };

  function setup() {
    const source = {
      options: { type: 'mysql' },
      query: jest
        .fn()
        .mockResolvedValue([
          { columnType: "enum('active','reserved','expired','canceled')" },
        ]),
    } as unknown as DataSource;
    const service = new SubscriptionSchemaService(source);
    Object.defineProperty(service, 'logger', { value: logger, writable: true });
    return service;
  }

  it('the manual DDL file covers the whole ledger table and stays additive/idempotent', () => {
    const sql = readFileSync(join(process.cwd(), SMS_USAGE_DDL_FILE), 'utf8');

    expect(sql).toContain('CREATE TABLE IF NOT EXISTS sms_usages');
    for (const column of SMS_USAGE_COLUMNS) {
      expect(sql).toContain(column);
    }
    // DDL فقط افزودنی است؛ هیچ دستور مخربی در فایل نیست
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(sql).not.toMatch(/DELETE FROM/i);
    expect(sql).not.toMatch(/UPDATE\s+\w+\s+SET/i);
  });

  it('delegates to ensureEntitySchema for every guarded entity at bootstrap', async () => {
    const service = setup();
    await service.onApplicationBootstrap();

    /*
     * دو موجودیت محافظت می‌شوند:
     *   • `SmsUsage` — دفتر مصرف پیامک
     *   • `SubscriptionPlan` — جدول پلن‌ها؛ ستون `plan_type` فقط با migration
     *     اضافه می‌شود و هر سه ای‌پی‌آی کد تخفیف به آن نیاز دارند (۵۰۳).
     */
    expect(ensureEntitySchema).toHaveBeenCalledTimes(2);
    const guardedTables = (ensureEntitySchema as jest.Mock).mock.calls.map(
      call => (call[1] as { name?: string })?.name,
    );
    expect(guardedTables).toEqual(
      expect.arrayContaining(['SmsUsage', 'SubscriptionPlan']),
    );
  });

  it('ستون‌های جاماندهٔ پلن (plan_type) را گزارش و اضافه می‌کند', async () => {
    (ensureEntitySchema as jest.Mock).mockResolvedValueOnce({
      table: 'sms_usages',
      created: false,
      addedColumns: [],
      warnings: [],
    });
    (ensureEntitySchema as jest.Mock).mockResolvedValueOnce({
      table: 'subscription_plans',
      created: false,
      addedColumns: ['plan_type'],
      warnings: [],
    });

    const service = setup();
    await service.onApplicationBootstrap();

    // اپراتور باید در لاگ ببیند که ستون کد تخفیف اضافه شده است.
    expect(logger.log).toHaveBeenCalledWith(
      expect.stringContaining('plan_type'),
    );
  });

  it('alters the old enum once, then leaves an upgraded enum untouched', async () => {
    let type = "enum('active','expired','canceled')";
    const query = jest.fn(async (sql: string) => {
      if (sql.startsWith('SELECT')) return [{ columnType: type }];
      type = "enum('active','reserved','expired','canceled')";
      return [];
    });
    const service = new SubscriptionSchemaService({
      query,
    } as unknown as DataSource);
    await service.onApplicationBootstrap();
    await service.onApplicationBootstrap();
    expect(
      query.mock.calls.filter(([sql]) => sql.startsWith('ALTER')),
    ).toHaveLength(1);
    expect(query).toHaveBeenCalledWith(
      expect.stringContaining("ENUM('active','reserved','expired','canceled')"),
    );
  });

  it('does not discard unknown custom enum values', async () => {
    const query = jest
      .fn()
      .mockResolvedValue([
        { columnType: "enum('active','expired','canceled','custom')" },
      ]);
    await new SubscriptionSchemaService({
      query,
    } as unknown as DataSource).onApplicationBootstrap();
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('does not touch the database when ENABLE_SCHEMA_MUTATIONS is off', async () => {
    (isRuntimeFlagEnabled as jest.Mock).mockReturnValue(false);
    const service = setup();
    await service.onApplicationBootstrap();

    expect(ensureEntitySchema).not.toHaveBeenCalled();
  });

  it('does not crash bootstrap when the guard itself fails', async () => {
    (ensureEntitySchema as jest.Mock).mockRejectedValue(
      new Error('CREATE denied'),
    );
    const service = setup();

    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('logs created/added-columns/warnings reports without throwing', async () => {
    (ensureEntitySchema as jest.Mock).mockResolvedValue({
      table: 'sms_usages',
      created: true,
      addedColumns: ['some_missing_column'],
      warnings: ['sample warning'],
    });
    const service = setup();

    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
  });
});
