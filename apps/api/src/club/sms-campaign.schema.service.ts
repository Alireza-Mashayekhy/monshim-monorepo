import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import { ensureEntitySchema } from 'src/common/utils/schema-guard.util';
import { DataSource } from 'typeorm';

import { SmsCampaign } from './entities/sms-campaign.entity';

/**
 * گارد اسکیمای جدول «کمپین پیامک گروهی» (`club_sms_campaigns`).
 *
 * ⚠️ باگ واقعی در production:
 *
 *   GET /api/club/campaigns  →  503 Service Unavailable
 *
 * جدول `club_sms_campaigns` در هیچ فایل `sql/` ساخته نمی‌شد و فقط با
 * `synchronize` (که در production خاموش است) به وجود می‌آمد. اولین درخواست به
 * این جدول `ER_NO_SUCH_TABLE` می‌گرفت و `AllExceptionsFilter` آن را به ۵۰۳
 * «زیرساخت پایگاه داده آماده نیست» تبدیل می‌کرد — پیامی که هم برای آرایشگر
 * گیج‌کننده بود و هم هیچ سرنخی از «جدول جا افتاده» نمی‌داد.
 *
 * این گارد idempotent است و مثل `ClubAutomaticSmsSchemaService` هرگز مانع بوت
 * نمی‌شود؛ فقط اگر ساخت جدول ممکن نبود، پیام روشن برای اپراتور لاگ می‌کند
 * (شامل نام فایل `sql/` که باید دستی اجرا شود).
 */
@Injectable()
export class SmsCampaignSchemaService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SmsCampaignSchemaService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!isRuntimeFlagEnabled('ENABLE_SCHEMA_MUTATIONS')) {
      return;
    }

    try {
      const report = await ensureEntitySchema(this.dataSource, SmsCampaign);

      if (report.created) {
        this.logger.log(
          `جدول «${report.table}» (کمپین پیامک باشگاه) ساخته شد.`,
        );
      } else if (report.addedColumns.length > 0) {
        this.logger.log(
          `ستون‌های جاماندهٔ «${report.table}» اضافه شد: ${report.addedColumns.join('، ')}`,
        );
      }

      for (const warning of report.warnings) {
        this.logger.warn(warning);
      }
    } catch (error) {
      this.logger.error(
        `ساخت خودکار جدول ${SmsCampaign.name} ناموفق بود؛ فایل sql/club-sms-campaigns.sql را دستی اجرا کنید. جزئیات: ${String(error)}`,
      );
    }
  }
}
