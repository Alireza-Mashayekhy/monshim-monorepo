// @nestjs/schedule فقط برای دکوریتورها لازم است؛ این تست هیچ cron اجرا نمی‌کند.
jest.mock('@nestjs/schedule', () => ({
  ScheduleModule: { forRoot: () => ({}) },
  Cron: () => () => undefined,
  CronExpression: {
    EVERY_HOUR: '0 0 * * * *',
    EVERY_10_MINUTES: '0 */10 * * * *',
  },
}));

import { getRepositoryToken } from '@nestjs/typeorm';
import { Booking } from 'src/booking/entities/booking.entity';
import { GlobalSchemaGuard } from 'src/common/schema/global-schema-guard.service';

import { AppModule } from '../app.module';
import { ClubModule } from './club.module';
import { ClubAutomaticSmsSchemaService } from './club-automatic-sms.schema.service';
import { ClubSchemaService } from './club-schema.service';
import { ClubAutomaticSmsLog } from './entities/club-automatic-sms-log.entity';
import { ClubAutomaticSmsSettings } from './entities/club-automatic-sms-settings.entity';
import { ClubCustomer } from './entities/club-customer.entity';
import { CustomerGroup } from './entities/customer-group.entity';
import { SmsCampaign } from './entities/sms-campaign.entity';
import { SmsCampaignSchemaService } from './sms-campaign.schema.service';

/**
 * قرارداد مالکیت schema: تمام DDL ها فقط توسط GlobalSchemaGuard انجام شوند.
 * ثبت هم‌زمان گاردهای club و گارد سراسری باعث race در CREATE/ALTER یک جدول
 * می‌شد و می‌توانست بعضی جدول‌ها یا ستون‌ها را نیمه‌کاره باقی بگذارد.
 */
describe('Club schema guard wiring', () => {
  it('گارد سراسری تنها مالکِ بوت و تعمیر schema برنامه است', () => {
    const rootProviders: unknown[] =
      Reflect.getMetadata('providers', AppModule) ?? [];
    const clubProviders: unknown[] =
      Reflect.getMetadata('providers', ClubModule) ?? [];

    expect(rootProviders).toContain(GlobalSchemaGuard);
    expect(clubProviders).not.toContain(ClubSchemaService);
    expect(clubProviders).not.toContain(ClubAutomaticSmsSchemaService);
    expect(clubProviders).not.toContain(SmsCampaignSchemaService);
  });

  it('entityهای لازم برای queryهای باشگاه در TypeOrmModule ثبت هستند', () => {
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
});
