import { getRepositoryToken } from '@nestjs/typeorm';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import { Booking } from 'src/booking/entities/booking.entity';

import { ClubModule } from './club.module';
import { ClubAutomaticSmsController } from './club-automatic-sms.controller';
import { ClubAutomaticSmsCron } from './club-automatic-sms.cron';
import { ClubAutomaticSmsSchemaService } from './club-automatic-sms.schema.service';
import { ClubAutomaticSmsService } from './club-automatic-sms.service';
import { ClubAutomaticSmsLog } from './entities/club-automatic-sms-log.entity';
import { ClubAutomaticSmsSettings } from './entities/club-automatic-sms-settings.entity';
import { ClubCustomer } from './entities/club-customer.entity';

// @nestjs/schedule فقط ESM است؛ در این تست به دکوریتور Cron نیازی نیست.
jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: { EVERY_10_MINUTES: '*/10 * * * *' },
}));

/**
 * تست سیم‌کشی ماژول پیامک خودکار باشگاه.
 *
 * هدف: مطمئن شویم `ClubModule` همهٔ وابستگی‌های سرویس/کرون/گارد اسکیمای
 * پیامک خودکار را تأمین می‌کند. اگر یکی از توکن‌های ریپازیتوری (مثلاً
 * `Booking` که برای «آخرین مراجعه» لازم است) در `forFeature` ثبت نشود،
 * بوت کل API با «can't resolve dependencies» شکست می‌خورد و در محیط
 * توسعه فقط وقتی متوجه می‌شویم که سرور بالا نیاید.
 *
 * چرا metadata و نه `Test.createTestingModule`: ساختن گراف کامل به
 * AuthGuard → Jwt → Redis → Users زنجیر می‌شود. بررسی مستقیم متادیتا
 * همان چیزی را می‌سنجد که خطای DI را ایجاد می‌کند، بدون آن زنجیره.
 */
describe('ClubModule — سیم‌کشی پیامک خودکار', () => {
  const imports = Reflect.getMetadata('imports', ClubModule) ?? [];
  const providers = Reflect.getMetadata('providers', ClubModule) ?? [];
  const controllers = Reflect.getMetadata('controllers', ClubModule) ?? [];

  /** توکن‌هایی که `TypeOrmModule.forFeature` باید export کند. */
  const requiredRepositories = [
    ClubAutomaticSmsSettings,
    ClubAutomaticSmsLog,
    // برای «آخرین مراجعهٔ» مشتری در پیامک ترمیم
    Booking,
    BarberProfile,
    ClubCustomer,
  ];

  it('همهٔ ریپازیتوری‌های لازم در forFeature ثبت شده‌اند', () => {
    /*
     * ⚠️ `TypeOrmModule.forFeature(...)` یک ماژول **پویا** برمی‌گرداند و
     * توکن‌های ریپازیتوری روی ویژگی `providers` همان آبجکت هستند، نه در
     * متادیتای `Reflect` (اولین نسخهٔ این تست با `Reflect.getMetadata` و
     * `map` روی `imports` می‌گشت و به‌طور تصادفی providers مربوط به
     * `SubscriptionModule` را برمی‌داشت — تست قرمز می‌شد برای چیزی که
     * سالم بود).
     */
    const featureModule = imports.find(
      (imported: any) => imported?.module?.name === 'TypeOrmModule',
    ) as { providers?: { provide?: unknown }[] } | undefined;

    expect(featureModule).toBeDefined();

    const tokens = (featureModule?.providers ?? [])
      .map(provider => provider?.provide)
      .filter((token): token is string => typeof token === 'string');

    for (const entity of requiredRepositories) {
      expect(tokens).toContain(getRepositoryToken(entity));
    }
  });

  it('سرویس و کرون provider هستند؛ schema guard به‌صورت سراسری اجرا می‌شود', () => {
    expect(providers).toContain(ClubAutomaticSmsService);
    expect(providers).toContain(ClubAutomaticSmsCron);
    // گارد محلی عمداً ثبت نیست تا با GlobalSchemaGuard روی DDL race نکند.
    expect(providers).not.toContain(ClubAutomaticSmsSchemaService);
  });

  it('کنترلر آرایشگر برای تب‌های دراور ثبت شده است', () => {
    expect(controllers).toContain(ClubAutomaticSmsController);
  });

  it('SubscriptionModule وارد شده تا سهمیهٔ پیامک قابل تزریق باشد', () => {
    // بدون این، `@Inject('USER_SUBSCRIPTION_SERVICE')` در سرویس خالی می‌ماند
    // و بوت شکست می‌خورد.
    const names = imports.map((imported: any) => imported?.name);
    expect(names).toContain('SubscriptionModule');
  });

  it('سرویس کمپین برای ارسال تک‌تک در دسترس است (forwardRef)', () => {
    // ارسال هر گیرنده با متن شخصی‌سازی‌شده از طریق SmsCampaignService
    // انجام می‌شود؛ اگر provider نباشد، سرویس خودکار ساخته نمی‌شود.
    expect(
      providers.map((provider: any) => provider?.name ?? provider),
    ).toContain('SmsCampaignService');
  });
});
