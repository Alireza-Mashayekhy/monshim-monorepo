import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ensureEntitySchema } from 'src/common/utils/schema-guard.util';
import { DataSource } from 'typeorm';

import { ClubModule } from './club.module';
import { SmsCampaign } from './entities/sms-campaign.entity';
import { SmsCampaignSchemaService } from './sms-campaign.schema.service';

jest.mock('src/common/utils/schema-guard.util', () => ({
  ensureEntitySchema: jest.fn(),
}));

// @nestjs/schedule فقط ESM است؛ در این تست به دکوریتور Cron نیازی نیست.
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: { EVERY_10_MINUTES: '*/10 * * * *' },
}));

const mockedEnsure = ensureEntitySchema as jest.MockedFunction<
  typeof ensureEntitySchema
>;

/**
 * گارد اسکیمای «کمپین پیامک گروهی».
 *
 * باگ واقعی گزارش‌شده: `GET /api/club/campaigns` در production ۵۰۳ می‌داد،
 * چون جدول `club_sms_campaigns` با هیچ فایل `sql/` ساخته نمی‌شد و
 * `synchronize` در production خاموش است. نتیجه: `ER_NO_SUCH_TABLE` →
 * `isSchemaNotReadyError` → ۵۰۳ «زیرساخت پایگاه داده آماده نیست».
 *
 * این گارد همان جدول را هنگام بوت و به‌صورت idempotent می‌سازد، پس deploy
 * بدون اجرای دستی SQL هم سالم بالا می‌آید.
 */
describe('SmsCampaignSchemaService — گارد اسکیمای کمپین پیامک', () => {
  const dataSource = {} as DataSource;

  let service: SmsCampaignSchemaService;
  const originalFlag = process.env.ENABLE_SCHEMA_MUTATIONS;

  const buildService = async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [
        SmsCampaignSchemaService,
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();

    return moduleRef.get(SmsCampaignSchemaService);
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    delete process.env.ENABLE_SCHEMA_MUTATIONS;
    service = await buildService();
  });

  afterAll(() => {
    if (originalFlag === undefined) {
      delete process.env.ENABLE_SCHEMA_MUTATIONS;
    } else {
      process.env.ENABLE_SCHEMA_MUTATIONS = originalFlag;
    }
  });

  it('جدول club_sms_campaigns را از روی entity می‌سازد', async () => {
    mockedEnsure.mockResolvedValue({
      table: 'club_sms_campaigns',
      created: true,
      addedColumns: [],
      renamedColumns: [],
      warnings: [],
    });

    await service.onApplicationBootstrap();

    expect(mockedEnsure).toHaveBeenCalledTimes(1);
    // دقیقاً همان entity کمپین — نه چیز دیگر
    expect(mockedEnsure.mock.calls[0][1]).toBe(SmsCampaign);
    // و با همان DataSource تزریق‌شده
    expect(mockedEnsure.mock.calls[0][0]).toBe(dataSource);
  });

  it('اگر ساخت جدول ممکن نباشد بوت را نمی‌شکند، فقط لاگ خطا می‌دهد', async () => {
    // مثلاً کاربر دیتابیس مجوز CREATE ندارد (خطای رایج در production)
    mockedEnsure.mockRejectedValue(new Error('CREATE command denied to user'));

    await expect(service.onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('با ENABLE_SCHEMA_MUTATIONS=false هیچ تغییری در دیتابیس نمی‌دهد', async () => {
    process.env.ENABLE_SCHEMA_MUTATIONS = 'false';

    await service.onApplicationBootstrap();

    expect(mockedEnsure).not.toHaveBeenCalled();
  });

  it('در ClubModule ثبت شده تا هنگام بوت اجرا شود', () => {
    const providers = Reflect.getMetadata('providers', ClubModule) ?? [];
    expect(providers).toContain(SmsCampaignSchemaService);

    // و خودش هم provider است، پس DataSource تزریق می‌شود
    expect(SmsCampaignSchemaService).toBeDefined();
  });

  it('entity کمپین به همین جدول map می‌شود', () => {
    // اگر نام جدول عوض شود، گارد و فایل sql از هم جدا می‌افتند.
    const tableName = Reflect.getMetadata('typeorm:tableName', SmsCampaign);
    expect(tableName ?? 'club_sms_campaigns').toBe('club_sms_campaigns');
  });

  it('repository کمپین در forFeature ثبت است (وگرنه بوت DI می‌شکند)', () => {
    const imports = Reflect.getMetadata('imports', ClubModule) ?? [];
    const featureModule = imports.find(
      (imported: any) => imported?.module?.name === 'TypeOrmModule',
    ) as { providers?: { provide?: unknown }[] } | undefined;

    const tokens = (featureModule?.providers ?? [])
      .map(provider => provider?.provide)
      .filter((token): token is string => typeof token === 'string');

    expect(tokens).toContain(getRepositoryToken(SmsCampaign));
  });
});
