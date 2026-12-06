import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BarberProfile } from 'src/barber/entities/barber.entity';
import { SmsIrService } from 'src/common/services/sms-ir.service';
import { SubscriptionModule } from 'src/subscription/subscription.module';
import { User } from 'src/users/entities/user.entity';

import { ClubController } from './club.controller';
import { ClubService } from './club.service';
import { ClubCustomer } from './entities/club-customer.entity';
import { CustomerGroup } from './entities/customer-group.entity';
import { SmsCampaign } from './entities/sms-campaign.entity';
import { SmsCampaignService } from './sms-campaign.service';
import { SmsCampaignsAdminController } from './sms-campaigns.admin.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ClubCustomer,
      CustomerGroup,
      SmsCampaign,
      BarberProfile,
      User,
    ]),
    // برای شرطِ استفاده از ارسال گروهی: بررسی و کسر سهمیهٔ پیامک آرایشگر
    // (`getAvailableSmsQuota` / `deductSms`) از `UserSubscriptionService`.
    SubscriptionModule,
  ],
  controllers: [ClubController, SmsCampaignsAdminController],
  providers: [ClubService, SmsCampaignService, SmsIrService],
  exports: [ClubService],
})
export class ClubModule {}
