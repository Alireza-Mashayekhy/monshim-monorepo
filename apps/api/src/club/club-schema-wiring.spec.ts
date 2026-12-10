import { getRepositoryToken } from '@nestjs/typeorm';
import { Booking } from 'src/booking/entities/booking.entity';
import { ensureEntitySchema } from 'src/common/utils/schema-guard.util';

import { ClubModule } from './club.module';
import { ClubSchemaService } from './club-schema.service';
import { ClubAutomaticSmsLog } from './entities/club-automatic-sms-log.entity';
import { ClubAutomaticSmsSettings } from './entities/club-automatic-sms-settings.entity';
import { ClubCustomer } from './entities/club-customer.entity';
import { CustomerGroup } from './entities/customer-group.entity';
import { SmsCampaign } from './entities/sms-campaign.entity';

jest.mock('src/common/utils/schema-guard.util', () => {
  const actual = jest.requireActual('src/common/utils/schema-guard.util');
  return { ...actual, ensureEntitySchema: jest.fn() };
});

// @nestjs/schedule فقط ESM است؛ این تست به دکوریتور Cron نیازی ندارد.
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: {
    EVERY_HOUR: '0 0 * * * *',
    EVERY_10_MINUTES: '0 */10 * * * *',
  },
}));

const mockedEnsure = ensureEntitySchema as jest.MockedFunction<
  typeof ensureEntitySchema
>;

/**
 * سیم‌کشی گارد جامع اسکیمای باشگاه.
 *
 * چرا این تست؟ اگر `ClubSchemaService` در `providers` نباشد، هیچ گاردی
 * جدول‌های `club_customers`/`customer_groups` را نمی‌سازد و **هر سه تب**
 * «مرکز پیامک باشگاه» در production ۵۰۳ می‌شود — همان باگ گزارش‌شده.
 * DI اشتباه هم باعث می‌شود کل API بالا نیاید، پس هر دو جنبه سنجیده می‌شود.
 */
describe('ClubSchemaService — سیم‌کشی و ترتیب', () => {
  const originalFlag = process.env.ENABLE_SCHEMA_MUTATIONS;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedEnsure.mockResolvedValue({
      table: 'x',
      created: false,
      addedColumns: [],
      renamedColumns: [],
      warnings: [],
    });
  });

  afterAll(() => {
    if (originalFlag === undefined) delete process.env.ENABLE_SCHEMA_MUTATIONS;
    else process.env.ENABLE_SCHEMA_MUTATIONS = originalFlag;
  });

  it('در ClubModule ثبت شده تا هنگام بوت اجرا شود', () => {
    const providers: unknown[] =
      Reflect.getMetadata('providers', ClubModule) ?? [];
    expect(providers).toContain(ClubSchemaService);
  });

  it('همهٔ پنج جدول باشگاه را با ترتیب والد→فرزند گارد می‌کند', async () => {
    process.env.ENABLE_SCHEMA_MUTATIONS = 'true';

    const service = new ClubSchemaService({} as never);
    await service.ensureReady();

    const guarded = mockedEnsure.mock.calls.map(call => call[1]);

    expect(guarded).toEqual([
      CustomerGroup,
      ClubCustomer,
      SmsCampaign,
      ClubAutomaticSmsSettings,
      ClubAutomaticSmsLog,
    ]);
  });

  it('برای ستون‌های قدیمی camelCase نام درست snake_case را می‌فرستد', async () => {
    process.env.ENABLE_SCHEMA_MUTATIONS = 'true';

    await new ClubSchemaService({} as never).ensureReady();

    const callFor = (entity: unknown) =>
      mockedEnsure.mock.calls.find(call => call[1] === entity);

    // بدون این renames، نصب‌هایی که ستون `messageIds`/`isDefault` دارند
    // تا ابد با ER_BAD_FIELD_ERROR (و ۵۰۳) شکست می‌خورند.
    expect(callFor(SmsCampaign)?.[2]?.renames).toEqual({
      messageIds: 'message_ids',
    });
    expect(callFor(CustomerGroup)?.[2]?.renames).toEqual({
      isDefault: 'is_default',
    });
  });

  it('جدول‌های وابسته به Booking هم در forFeature هستند (وگرنه DI می‌شکند)', () => {
    const imports: any[] = Reflect.getMetadata('imports', ClubModule) ?? [];
    const featureModule = imports.find(
      imported => imported?.module?.name === 'TypeOrmModule',
    ) as { providers?: { provide?: unknown }[] } | undefined;

    const tokens = (featureModule?.providers ?? [])
      .map(provider => provider?.provide)
      .filter((token): token is string => typeof token === 'string');

    for (const entity of [
      CustomerGroup,
      ClubCustomer,
      SmsCampaign,
      ClubAutomaticSmsSettings,
      ClubAutomaticSmsLog,
      Booking,
    ]) {
      expect(tokens).toContain(getRepositoryToken(entity));
    }
  });

  it('شکست گارد، بوت را نمی‌شکند و اجرای بعدی دوباره تلاش می‌کند', async () => {
    process.env.ENABLE_SCHEMA_MUTATIONS = 'true';

    mockedEnsure.mockRejectedValueOnce(new Error('CREATE denied'));

    const service = new ClubSchemaService({} as never);
    // نباید throw کند: یک DDL ناموفق نباید API را از دسترس خارج کند.
    await expect(service.ensureReady()).resolves.toBeUndefined();

    // و نباید «برای همیشه خراب» بماند.
    mockedEnsure.mockClear();
    await service.ensureReady();
    expect(mockedEnsure).toHaveBeenCalledTimes(5);
  });
});
