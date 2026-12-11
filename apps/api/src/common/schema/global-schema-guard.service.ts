import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import {
  ensureEntitySchema,
  inspectEntitySchema,
  SchemaGap,
} from 'src/common/utils/schema-guard.util';
import {
  DataSource,
  EntityMetadata,
  EntityTarget,
  ObjectLiteral,
} from 'typeorm';

import { SchemaBootReport, setSchemaBootReport } from './schema-boot-report';

/**
 * نام‌های قدیمی ستون‌هایی که در نسخه‌های قبلی با نام property ساخته شده‌اند.
 * این نقشه باید در تنها گاردِ مسئول جدول‌های باشگاه اعمال شود؛ اجرای چند
 * گاردِ هم‌زمان برای یک جدول باعث race در CREATE/ALTER و خروجی schema نیمه‌کاره
 * می‌شد.
 */
const LEGACY_COLUMN_RENAMES: Record<string, Record<string, string>> = {
  customer_groups: { isDefault: 'is_default' },
  club_sms_campaigns: { messageIds: 'message_ids' },
};

/**
 * گارد اسکیمای **سراسری** — آخرین لایهٔ دفاع در برابر ۵۰۳ «زیرساخت پایگاه
 * داده آماده نیست».
 *
 * ## چرا این فایل وجود دارد (باگ واقعیِ گزارش‌شده)
 *
 * کاربر گزارش داد: **همه**ٔ ای‌پی‌آی‌های زیر `/club/` (مشتریان، گروه‌ها،
 * کمپین‌ها، پیامک خودکار) با ۵۰۳ شکست می‌خورند. بررسی دقیق نشان داد:
 *
 *  ۱. `AllExceptionsFilter` هر `ER_NO_SUCH_TABLE` / `ER_BAD_FIELD_ERROR` را
 *     به همان پیام ۵۰۳ تبدیل می‌کند؛ یعنی ریشه همیشه «جدول/ستون جا افتاده» است.
 *  ۲. **اولین کوئریِ همهٔ متدهای `ClubController`** `getBarberProfile()` است
 *     که روی جدول `barber_profile` یک `findOne` می‌زند و **همهٔ ستون‌های entity
 *     را** SELECT می‌کند. پس اگر `barber_profile` حتی یک ستون کم داشته باشد،
 *     هر چهار خانوادهٔ `/club/*` با همان ۵۰۳ می‌شکنند.
 *  ۳. گاردهای قبلی فقط **جدول‌های باشگاه** را پوشش می‌دادند. `barber_profile`
 *     هرگز گارد عمومی نداشت: `BarberService.onModuleInit` فقط یک لیست *ثابت*
 *     از چند ستون را ALTER می‌زند. مستندات خودِ پروژه هم این را می‌گفت:
 *       • `sql/slot-interval-minutes.sql` → 🟠 «**هیچ گاردی ندارد**؛ `SELECT`
 *         پروفایل با `ER_BAD_FIELD_ERROR` می‌شکند»
 *       • `sql/public-page.sql` (بخش `slug`) → 🟠 «**هیچ گارد بوت ندارد**»
 *       • `rating` / `review_count` → در هیچ فایل `sql/` اصلاً وجود ندارند
 *
 * یعنی رفع‌های پیاپیِ قبلی (گارد باشگاه، rename ستون‌ها، فایل‌های SQL)
 * روی جدول اشتباهی بودند و به همین دلیل «چند بار بررسی شد ولی درست نشد».
 *
 * ## کار این گارد
 *
 * در بوت روی **هر entityِ ثبت‌شده در DataSource** یک `ensureEntitySchema`
 * می‌زند. همین گارد تنها مالک DDL جدول‌های باشگاه است تا چند hook موازی
 * روی یک جدول race نکنند؛ renameهای قدیمی باشگاه نیز همین‌جا انجام می‌شوند:
 *
 *  • جدول نیست → از روی متادیتای entity ساخته می‌شود (ترتیب، از والد به فرزند،
 *    بر اساس FOREIGN KEY تا MySQL با «Failed to open the referenced table»
 *    ردشان نکند).
 *  • ستون جا افتاده → idempotent اضافه می‌شود؛ نام‌های قدیمی مشخص‌شده نیز
 *    با حفظ داده تغییر می‌کنند و هیچ ستونی حذف نمی‌شود.
 *  • `ENABLE_SCHEMA_MUTATIONS=false` → فقط **بازرسیِ فقط‌خواندنی**؛ هیچ DDL
 *    اجرا نمی‌شود ولی دقیقاً گزارش می‌دهد کدام فایل `sql/` باید دستی زده شود.
 *
 * شکستش هرگز بوت را متوقف نمی‌کند؛ فقط گزارشِ روشن به اپراتور می‌دهد و
 * نتیجهٔ بازبینی نهایی را در `schema-boot-report` می‌گذارد تا `/api/health`
 * بتواند «تعداد» شکاف‌ها را گزارش کند.
 */
@Injectable()
export class GlobalSchemaGuard implements OnApplicationBootstrap {
  private readonly logger = new Logger(GlobalSchemaGuard.name);
  /** تضمین یک‌بار اجرا در هر پروسه — از تکرار DDL جلوگیری می‌کند. */
  private ready: Promise<void> | null = null;

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ensureReady();
  }

  /**
   * نقطهٔ ورود گارد؛ هنگام بوت (و در تست‌ها) صدا زده می‌شود.
   *
   * نتیجه کش می‌شود: در حالت سالم برای همیشه (هیچ کوئری اضافه‌ای روی مسیر
   * درخواست نمی‌افتد) و در حالت شکست پاک می‌شود تا فراخوانی بعدی دوباره
   * تلاش کند (مثلاً پس از دادن دسترسی `ALTER`).
   */
  async ensureReady(): Promise<void> {
    if (!this.ready) {
      this.ready = this.runOnce().catch(error => {
        this.logger.error(
          `گارد اسکیمای سراسری ناموفق بود؛ با اجرای دستی فایل‌های ` +
            `apps/api/sql (پیش‌تر با PRE-DEPLOY-CHECK.sql وضعیت را ببینید) ` +
            `می‌توانید مشکل را رفع کنید. جزئیات: ${String(error)}`,
        );
        this.ready = null;
      });
    }

    await this.ready;
  }

  private async runOnce(): Promise<void> {
    const mutationsEnabled = isRuntimeFlagEnabled('ENABLE_SCHEMA_MUTATIONS');
    const metas = this.dataSource.entityMetadatas.filter(
      meta => typeof meta.target === 'function',
    );

    const createdTables: string[] = [];
    const addedColumns: Record<string, string[]> = {};
    const renamedColumns: Record<string, string[]> = {};
    const warnings: string[] = [];
    const failedTables: string[] = [];

    if (mutationsEnabled) {
      const ordered = orderByDependencies(metas);

      // فاز ۱ — اسکلِت: اول همهٔ جدول‌های ناموجود، با ترتیب FOREIGN KEY.
      // فاز ۲ — ستون‌ها: حالا که همهٔ جدول‌ها هستند، ستون‌های جامانده را
      // اضافه می‌کنیم. این فازبندی عمدی است: اگر ستون‌گذاری با ساختِ
      // جدول‌ها قاطی شود، `ALTER TABLE` روی جدولی که فرزندانش به جدولِ
      // هنوزساخته‌نشده FK دارند می‌تواند شکست بخورد (درایور SQLite هنگام
      // بازسازی جدول سلسلهٔ FK را دنبال می‌کند و «no such table» می‌دهد).
      for (const phase of ['tables', 'columns'] as const) {
        for (const meta of ordered) {
          try {
            const report = await ensureEntitySchema(
              this.dataSource,
              toEntityTarget(meta),
              {
                only: phase,
                renames:
                  phase === 'columns'
                    ? LEGACY_COLUMN_RENAMES[meta.tableName]
                    : undefined,
              },
            );
            if (report.created) createdTables.push(report.table);
            if (report.addedColumns.length > 0) {
              addedColumns[report.table] = report.addedColumns;
            }
            if (report.renamedColumns.length > 0) {
              renamedColumns[report.table] = report.renamedColumns;
            }
            warnings.push(...report.warnings);
          } catch (error) {
            failedTables.push(meta.tableName);
            this.logger.error(
              `ساخت/تعمیر جدول «${meta.tableName}» (فاز ${phase}) ناموفق بود: ` +
                String(error),
            );
          }
        }
      }
    }

    // بازبینی نهایی: نه آنچه فکر می‌کنیم ساختیم، بلکه آنچه واقعاً هست.
    const gaps = await this.inspect(metas);

    const report: SchemaBootReport = {
      ranAt: new Date().toISOString(),
      mutationsEnabled,
      createdTables,
      addedColumns,
      renamedColumns,
      warnings,
      failedTables,
      missingTables: gaps.map(gap => gap.table),
      // فقط جدول‌هایی که واقعاً ستون کم دارند؛ وگرنه «جدول ناموجود» هم
      // هم‌زمان در هر دو فهرست می‌افتاد و گزارش تکراری/خالی می‌شد.
      missingColumns: Object.fromEntries(
        gaps
          .filter(gap => gap.missingColumns.length > 0)
          .map(gap => [gap.table, gap.missingColumns]),
      ),
    };
    setSchemaBootReport(report);

    this.logReport(report);
  }

  /** بازرسی فقط‌خواندنیِ همهٔ entityها؛ هرگز throw نمی‌کند. */
  private async inspect(metas: EntityMetadata[]): Promise<SchemaGap[]> {
    const gaps: SchemaGap[] = [];
    for (const meta of metas) {
      const gap = await inspectEntitySchema(
        this.dataSource,
        toEntityTarget(meta),
      );
      if (gap) gaps.push(gap);
    }
    return gaps;
  }

  private logReport(report: SchemaBootReport): void {
    for (const warning of report.warnings) this.logger.warn(warning);

    if (report.createdTables.length > 0) {
      this.logger.log(
        `جدول‌های ناموجود ساخته شدند: ${report.createdTables.join('، ')}`,
      );
    }

    const addedEntries = Object.entries(report.addedColumns);
    if (addedEntries.length > 0) {
      this.logger.log(
        `ستون‌های جامانده اضافه شدند: ${addedEntries
          .map(([table, columns]) => `${table}(${columns.join('، ')})`)
          .join(' — ')}`,
      );
    }

    const renamedEntries = Object.entries(report.renamedColumns);
    if (renamedEntries.length > 0) {
      this.logger.log(
        `نام ستون‌های قدیمی اصلاح شدند: ${renamedEntries
          .map(([table, columns]) => `${table}(${columns.join('، ')})`)
          .join(' — ')}`,
      );
    }

    const hasGap =
      report.missingTables.length > 0 ||
      Object.keys(report.missingColumns).length > 0;

    if (!hasGap && report.failedTables.length === 0) {
      this.logger.log(
        `گارد اسکیمای سراسری: همهٔ ${this.dataSource.entityMetadatas.length} ` +
          'جدول/entity کامل است.',
      );
      return;
    }

    if (!report.mutationsEnabled) {
      this.logger.error(
        'گارد اسکیمای سراسری: ENABLE_SCHEMA_MUTATIONS خاموش است، پس هیچ ' +
          'DDL اجرا نشد. برای رفعِ شکاف‌های زیر، فایل sql/ مربوطه را دستی ' +
          'اجرا کنید یا پرچم را true بگذارید و سرویس را ری‌استارت کنید:\n' +
          this.describeGaps(report),
      );
      return;
    }

    this.logger.error(
      'گارد اسکیمای سراسری نتوانست همهٔ جدول/ستون‌ها را کامل کند (احتمالاً ' +
        'دسترسی CREATE/ALTER نیست). تا رفعش، درخواست‌های وابسته ۵۰۳ می‌گیرند. ' +
        `اول mysql -u ... < apps/api/sql/PRE-DEPLOY-CHECK.sql را بزنید تا ` +
        'دقیقاً ببینید چه چیزی MISSING است، بعد فایل sql/ مربوطه را اجرا کنید:\n' +
        this.describeGaps(report),
    );
  }

  private describeGaps(report: SchemaBootReport): string {
    const lines: string[] = [];
    for (const table of report.missingTables) {
      lines.push(`  ❌ جدول ناموجود: ${table}`);
    }
    for (const [table, columns] of Object.entries(report.missingColumns)) {
      lines.push(`  ❌ ${table}: ستون(های) جامانده ← ${columns.join('، ')}`);
    }
    for (const table of report.failedTables) {
      lines.push(`  ⚠️ ساخت/تعمیر جدول ناموفق: ${table}`);
    }
    return lines.join('\n');
  }
}

/** targetِ یک متادیتا که در `runOnce` به‌صورت function فیلتر شده است. */
function toEntityTarget(meta: EntityMetadata): EntityTarget<ObjectLiteral> {
  return meta.target;
}

/**
 * ترتیب ساخت جدول‌ها بر اساس FOREIGN KEY: والد همیشه پیش از فرزند.
 *
 * چرا لازم است؟ MySQL کل `CREATE TABLE` را با `ERROR 1824: Failed to open
 * the referenced table` رد می‌کند؛ اگر `club_automatic_sms_logs` پیش از
 * `club_customers` ساخته شود، **هیچ‌کدام** ساخته نمی‌شوند و همان ۵۰۳ِ اولیه
 * می‌ماند. حلقهٔ وابستگی (self-FK یا circular) هم شکسته می‌شود تا گارد
 * هرگز متوقف نشود.
 */
function orderByDependencies(metas: EntityMetadata[]): EntityMetadata[] {
  const remaining = new Map(metas.map(meta => [meta.tableName, meta]));
  const ordered: EntityMetadata[] = [];

  let progress = true;
  while (remaining.size > 0 && progress) {
    progress = false;
    for (const [name, meta] of [...remaining]) {
      const blockedByParent = meta.foreignKeys.some(fk => {
        const parent = fk.referencedEntityMetadata?.tableName;
        return !!parent && parent !== name && remaining.has(parent);
      });
      if (blockedByParent) continue;
      ordered.push(meta);
      remaining.delete(name);
      progress = true;
    }
  }

  // باقی‌مانده (حلقه/وابستگی متقابل) — به همان ترتیبِ باقی‌مانده اضافه می‌شوند.
  ordered.push(...remaining.values());
  return ordered;
}
