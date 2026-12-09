import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import { Booking } from 'src/booking/entities/booking.entity';
import { SmsIrService } from 'src/common/services/sms-ir.service';
import { SubscriptionModule } from 'src/subscription/subscription.module';
import { User } from 'src/users/entities/user.entity';

import { ClubController } from './club.controller';
import { ClubService } from './club.service';
import { ClubAutomaticSmsController } from './club-automatic-sms.controller';
import { ClubAutomaticSmsCron } from './club-automatic-sms.cron';
import { ClubAutomaticSmsSchemaService } from './club-automatic-sms.schema.service';
import { ClubAutomaticSmsService } from './club-automatic-sms.service';
import { ClubSchemaService } from './club-schema.service';
import { ClubAutomaticSmsLog } from './entities/club-automatic-sms-log.entity';
import { ClubAutomaticSmsSettings } from './entities/club-automatic-sms-settings.entity';
import { ClubCustomer } from './entities/club-customer.entity';
import { CustomerGroup } from './entities/customer-group.entity';
import { SmsCampaign } from './entities/sms-campaign.entity';
import { SmsCampaignSchemaService } from './sms-campaign.schema.service';
import { SmsCampaignService } from './sms-campaign.service';
import { SmsCampaignsAdminController } from './sms-campaigns.admin.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ClubCustomer,
      CustomerGroup,
      SmsCampaign,
      ClubAutomaticSmsSettings,
      ClubAutomaticSmsLog,
      BarberProfile,
      User,
      // برای محاسبهٔ «آخرین مراجعه» مشتری در پیامک ترمیم.
      Booking,
    ]),
    // برای شرطِ استفاده از ارسال گروهی: بررسی و کسر سهمیهٔ پیامک آرایشگر
    // (`getAvailableSmsQuota` / `deductSms`) از `UserSubscriptionService`.
    SubscriptionModule,
  ],
  controllers: [
    ClubController,
    SmsCampaignsAdminController,
    ClubAutomaticSmsController,
  ],
  providers: [
    ClubService,
    SmsCampaignService,
    SmsIrService,
    ClubAutomaticSmsService,
    ClubAutomaticSmsCron,
    /*
     * گارد جامع اسکیمای باشگاه مشتریان — **همهٔ پنج جدول** با ترتیب درست
     * (والد قبل از فرزند) و با هم‌نام‌سازی ستون‌های قدیمی camelCase به
     * snake_case. علت وجودش: جدول‌های `club_customers` و `customer_groups`
     * هیچ گاردی نداشتند و چند ستون (`is_default`، `message_ids`) نام
     * entity با نام SQL یکی نبود؛ نتیجه، ۵۰۳ شدن **هر سه تب** «مرکز پیامک
     * باشگاه» بود.
     */
    ClubSchemaService,
    /*
     * گاردهای قبلی عمداً نگه داشته شده‌اند (نه حذف): تست‌های واحد و
     * `PRE-DEPLOY-CHECK`/`ENVIRONMENT.md` به آن‌ها اشاره دارند و اجرای
     * دوبارهٔ idempotent آن‌ها هزینه‌ای ندارد. `ClubSchemaService` نسخهٔ
     * کامل و ترتیب‌دار همان کار است.
     */
    ClubAutomaticSmsSchemaService,
    SmsCampaignSchemaService,
  ],
  exports: [ClubService],
})
export class ClubModule {}
