import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import {
  ensureEntitySchema,
  EntitySchemaOptions,
  TableSchemaReport,
} from 'src/common/utils/schema-guard.util';
import { DataSource, ObjectType } from 'typeorm';

import { ClubAutomaticSmsLog } from './entities/club-automatic-sms-log.entity';
import { ClubAutomaticSmsSettings } from './entities/club-automatic-sms-settings.entity';
import { ClubCustomer } from './entities/club-customer.entity';
import { CustomerGroup } from './entities/customer-group.entity';
import { SmsCampaign } from './entities/sms-campaign.entity';

interface GuardedEntity {
  entity: ObjectType<unknown>;
  options?: EntitySchemaOptions;
}

/**
 * ستون‌هایی که در نسخه‌های قبلی با نام camelCase ساخته شده‌اند و اکنون
 * نام snake_case دارند. نقشه از «نام فعلی در دیتابیس» به «نام درست» است.
 *
 * ⚠️ چرا لازم است؟
 * TypeORM برای propertyِ بدون `name` نام خودِ property را ستون می‌گیرد،
 * ولی فایل‌های `sql/` همین ستون‌ها را snake_case می‌سازند. یعنی یک جدول
 * بسته به اینکه با `synchronize`/گاردِ بوت ساخته شود یا با فایل SQL،
 * شکل متفاوتی پیدا می‌کرد. بدون این تغییر نام، هر کوئری با
 * `ER_BAD_FIELD_ERROR` و در نتیجه ۵۰۳ شکست می‌خورد.
 */
const COLUMN_RENAMES: Record<string, Record<string, string>> = {
  SmsCampaign: { messageIds: 'message_ids' },
  CustomerGroup: { isDefault: 'is_default' },
};

/**
 * ترتیب مهم است، نه تصادفی:
 *  • `customer_groups` باید قبل از `club_customers` باشد (FK روی `group_id`)؛
 *  • `club_customers` باید قبل از `club_automatic_sms_logs` باشد (FK روی
 *    `customer_id`). اگر جدول والد نباشد، MySQL کل CREATE TABLE را با
 *    «Failed to open the referenced table» رد می‌کند و جدول لاگ ساخته
 *    نمی‌شود.
 */
const GUARDED_ENTITIES: GuardedEntity[] = (
  [
    CustomerGroup,
    ClubCustomer,
    SmsCampaign,
    ClubAutomaticSmsSettings,
    ClubAutomaticSmsLog,
  ] as ObjectType<unknown>[]
).map(entity => ({
  entity,
  options: { renames: COLUMN_RENAMES[entity.name] },
}));

/**
 * گارد اسکیمای کامل «مرکز پیامک باشگاه مشتریان».
 *
 * ## باگ واقعی که این فایل رفع می‌کند
 *
 * در پنل آرایشگر، باز کردن دراور «مرکز پیامک باشگاه» باعث می‌شد **هر سه
 * تب** (گروهی، تولد، ترمیم) با ۵۰۳ («زیرساخت پایگاه داده برای این بخش
 * آماده نیست») شکست بخورند. دو علت هم‌زمان:
 *
 *  ۱. جدول‌های `club_customers` و `customer_groups` هیچ گاردی نداشتند؛ در
 *     production که `synchronize` خاموش است، اگر فایل `sql/` اجرا نشده
 *     باشد وجود ندارند.
 *  ۲. چند ستون در entity نام پیش‌فرض (camelCase) داشتند ولی فایل SQL و
 *     جدولِ ساخته‌شده در نصب‌های قبلی snake_case است (`messageIds` در مقابل
 *     `message_ids`، `isDefault` در مقابل `is_default`). یعنی حتی وقتی
 *     جدول‌ها وجود داشتند، کوئری با `ER_BAD_FIELD_ERROR` شکست می‌خورد.
 *
 * چون هر سه تب در یک دراور سوار می‌شوند و `useSmsCampaigns`/`useClubCustomers`
 * بی‌قید به تب صدا زده می‌شوند، یک ستون اشتباه کافی بود تا کل دراور ۵۰۳
 * بدهد — دقیقاً همان چیزی که کاربر گزارش کرد.
 *
 * ## چرا یک گارد واحد و نه سه گارد جدا؟
 * ترتیب ساخت به FK بین این جدول‌ها وابسته است؛ چند `OnApplicationBootstrap`
 * جدا ترتیب تضمین‌شده ندارند و گارد لاگ (که FK به `club_customers` دارد)
 * می‌توانست قبل از ساخت جدول والد اجرا شود و شکست بخورد. اینجا همه با
 * ترتیب صریح و در یک نقطه ساخته/تعمیر می‌شوند.
 *
 * گارد کاملاً idempotent است: اگر همه‌چیز درست باشد فقط چند کوئری سبک روی
 * اسکیمای پایگاه داده می‌زند (بدون نوشتن). شکستش هرگز مانع بوت نمی‌شود و
 * فقط لاگ روشن برای اپراتور می‌دهد.
 */
@Injectable()
export class ClubSchemaService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ClubSchemaService.name);
  /** تضمین یک‌بار اجرا در هر پروسه — از فراخوانی دوبارهٔ DDL جلوگیری می‌کند. */
  private ready: Promise<void> | null = null;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ensureReady();
  }

  /**
   * نقطهٔ ورود گارد؛ هنگام بوت (و در تست‌ها) صدا زده می‌شود.
   *
   * نتیجه کش می‌شود تا از هر فراخوانی دوباره DDL اجرا نشود:
   *  • حالت سالم → کش برای همیشه؛ هیچ کوئری اضافه‌ای در مسیر درخواست نیست.
   *  • حالت شکست → کش پاک می‌شود تا فراخوانی بعدی (بوت بعدی یا تست) دوباره
   *    تلاش کند؛ مثلاً پس از اینکه دسترسی `ALTER` داده شد یا پایگاه داده
   *    در دسترس قرار گرفت.
   *
   * عمداً روی مسیر درخواست‌های کاربر صدا زده **نمی‌شود**: DDL در هر درخواست
   * می‌تواند قفل و تأخیر ایجاد کند. اگر گارد هنگام بوت با پرچم خاموش اجرا
   * شده باشد، راه درست روشن‌کردن `ENABLE_SCHEMA_MUTATIONS` و ری‌استارت است
   * (`sql/club-*.sql` هم دستی قابل اجراست).
   */
  async ensureReady(): Promise<void> {
    if (!this.ready) {
      this.ready = this.runOnce().catch(error => {
        // خطای غیرمنتظرهٔ DDL ادامهٔ کار سرویس را نمی‌بندد؛ درخواست‌ها با
        // پیام روشن «زیرساخت آماده نیست» پاسخ می‌گیرند و لاگ سرنخ دارد.
        this.logger.error(
          `گارد اسکیمای باشگاه مشتریان ناموفق بود؛ فایل‌های sql/club-*.sql را دستی اجرا کنید. جزئیات: ${String(error)}`,
        );
        // فراخوانی بعدی دوباره تلاش کند (مثلاً پس از رفع دسترسی یا بالا
        // آمدن پایگاه داده). عمداً فقط در مسیر شکست؛ در حالت سالم کش
        // می‌ماند تا هیچ درخواستی DDL اجرا نکند.
        this.ready = null;
      });
    }

    await this.ready;
  }

  /**
   * یک دور تلاش: هر جدول مستقل گارد می‌شود تا شکست یکی (مثلاً نبود جدول
   * والد) بقیه را متوقف نکند. اگر حتی یکی ناموفق بماند، کش پاک می‌شود تا
   * فراخوانی بعدی دوباره تلاش کند؛ ولی چون گارد فقط هنگام بوت صدا زده
   * می‌شود، در حالت عادی هیچ کوئری DDL روی مسیر درخواست کاربر نمی‌افتد.
   */
  private async runOnce(): Promise<void> {
    if (!isRuntimeFlagEnabled('ENABLE_SCHEMA_MUTATIONS')) {
      return;
    }

    const failed: string[] = [];

    for (const { entity, options } of GUARDED_ENTITIES) {
      try {
        const report = await ensureEntitySchema(
          this.dataSource,
          entity,
          options,
        );
        this.report(report);
      } catch (error) {
        failed.push(entity.name);
        this.logger.error(
          `ساخت/تعمیر خودکار جدول ${entity.name} ناموفق بود؛ در صورت نیاز فایل‌های پوشهٔ sql/ را دستی اجرا کنید. جزئیات: ${String(error)}`,
        );
      }
    }

    if (failed.length > 0) {
      this.logger.error(
        `گارد اسکیمای باشگاه مشتریان برای ${failed.join('، ')} کامل نشد؛ ` +
          'مرکز پیامک باشگاه تا اجرای sql/club-*.sql یا پرچم ' +
          'ENABLE_SCHEMA_MUTATIONS ممکن است ۵۰۳ بدهد.',
      );
      this.ready = null;
    }
  }

  private report(report: TableSchemaReport): void {
    if (report.created) {
      this.logger.log(
        `جدول «${report.table}» (باشگاه مشتریان) وجود نداشت و خودکار ساخته شد.`,
      );
    }
    if (report.addedColumns.length > 0) {
      this.logger.log(
        `ستون‌های جاماندهٔ «${report.table}» اضافه شد: ${report.addedColumns.join('، ')}`,
      );
    }
    if (report.renamedColumns.length > 0) {
      this.logger.log(
        `ستون‌های هم‌نام‌سازی‌نشدهٔ «${report.table}» اصلاح شد: ${report.renamedColumns.join('، ')}`,
      );
    }
    for (const warning of report.warnings) {
      this.logger.warn(warning);
    }
  }
}
