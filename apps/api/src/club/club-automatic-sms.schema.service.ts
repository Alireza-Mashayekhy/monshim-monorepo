import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import { ensureEntitySchema } from 'src/common/utils/schema-guard.util';
import { DataSource } from 'typeorm';

import { ClubAutomaticSmsLog } from './entities/club-automatic-sms-log.entity';
import { ClubAutomaticSmsSettings } from './entities/club-automatic-sms-settings.entity';

/**
 * گارد اسکیمای جدول‌های پیامک خودکار.
 *
 * ⚠️ چرا جدی است؟ در production، `synchronize` خاموش است و جدول فقط با
 * فایل‌های `sql/` ساخته می‌شود. اگر این دو جدول نباشند:
 *  • دراور باشگاه هنگام باز شدن تب «تولد/ترمیم» با ۵۰۰ می‌شکند،
 *  • و بدتر: cron هر ۱۰ دقیقه خطلاگ می‌دهد و هیچ پیامکی نمی‌رود —
 *    یعنی قابلیت «خریداری‌شده» بی‌صدا مرده است، بدون اینکه کاربر بفهمد.
 *
 * این گارد idempotent است و مثل `BookingSchemaService` هرگز مانع بوت
 * نمی‌شود؛ فقط پیام روشن برای اپراتور لاگ می‌کند.
 */
const GUARDED_ENTITIES = [ClubAutomaticSmsSettings, ClubAutomaticSmsLog];

@Injectable()
export class ClubAutomaticSmsSchemaService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ClubAutomaticSmsSchemaService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap(): Promise<void> {
    if (!isRuntimeFlagEnabled('ENABLE_SCHEMA_MUTATIONS')) {
      return;
    }

    for (const entity of GUARDED_ENTITIES) {
      try {
        const report = await ensureEntitySchema(this.dataSource, entity);

        if (report.created) {
          this.logger.log(
            `جدول «${report.table}» (پیامک خودکار باشگاه) ساخته شد.`,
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
          `ساخت خودکار جدول ${entity.name} ناموفق بود؛ فایل sql/club-automatic-sms.sql را دستی اجرا کنید. جزئیات: ${String(error)}`,
        );
      }
    }
  }
}
