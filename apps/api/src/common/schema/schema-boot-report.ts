/**
 * انبارهٔ گزارشِ «گارد اسکیمای سراسری» از آخرین بوت.
 *
 * چرا یک module-level singleton است؟
 *  گارد سراسری عمداً در `AppModule` ثبت شده (چون هوک‌های `onApplicationBootstrap`
 *  ماژول‌های برگِ ابتدا و ریشهٔ آخر اجرا می‌شوند — پس گاردِ ریشه بعد از همهٔ
 *  گاردهای ماژولیِ دارای `renames` اجرا می‌شود). اما `HealthModule` نمی‌تواند
 *  providerِ ماژولِ پدرش را inject کند. این انبارهٔ کوچک همان اطلاعات را
 *  بدون هیچ وابستگی به DI در دسترس `HealthService` می‌گذارد.
 *
 * فقط از سمت سرور خوانده/نوشته می‌شود؛ در هیچ پاسخ HTTP نام جدول/ستون
 * داده نمی‌شود (endpoint سلامت فقط «تعداد» می‌دهد تا ساختار داخلی دیتابیس
 * برای عموم افشا نشود).
 */

export interface SchemaBootReport {
  /** زمان اجرای گارد (ISO) */
  ranAt: string;
  /** آیا اجازهٔ DDL داده شده بود؟ (`ENABLE_SCHEMA_MUTATIONS`) */
  mutationsEnabled: boolean;
  /** جدول‌هایی که در این بوت از نو ساخته شدند */
  createdTables: string[];
  /** ستون‌های اضافه‌شده، به‌تفکیک جدول */
  addedColumns: Record<string, string[]>;
  /** نام ستون‌های قدیمی که با حفظ داده rename شدند، به‌تفکیک جدول */
  renamedColumns: Record<string, string[]>;
  /** خطاهایی که گارد را متوقف نکردند */
  warnings: string[];
  /** جدول‌هایی که ساخت/تعمیرشان شکست خورد */
  failedTables: string[];
  /** ❌ جدول‌هایی که **هنوز** وجود ندارند (نتیجهٔ بازبینی نهایی) */
  missingTables: string[];
  /** ❌ ستون‌هایی که **هنوز** جا افتاده‌اند (نتیجهٔ بازبینی نهایی) */
  missingColumns: Record<string, string[]>;
}

let current: SchemaBootReport | null = null;

export function setSchemaBootReport(report: SchemaBootReport): void {
  current = report;
}

export function getSchemaBootReport(): SchemaBootReport | null {
  return current;
}

/** آیا اسکیمای همهٔ entityهای ثبت‌شده کامل است؟ */
export function isSchemaComplete(
  report: SchemaBootReport | null = current,
): boolean {
  if (!report) return false;
  return (
    report.missingTables.length === 0 &&
    Object.keys(report.missingColumns).length === 0
  );
}
