/**
 * گارد اسکیمای پایگاه داده.
 *
 * در محیط توسعه `synchronize` روشن است و TypeORM جدول‌ها را خودش می‌سازد، اما در
 * production این گزینه خاموش است و جدول‌های تازه باید با فایل‌های `sql/` ساخته
 * شوند. اگر آن فایل‌ها اجرا نشوند، اولین درخواست به آن جدول با خطای
 * «table doesn't exist» به یک HTTP 500 بی‌معنا برای کاربر تبدیل می‌شود
 * (نمونهٔ واقعی: ساخت کد تخفیف در پنل ادمین).
 *
 * این کمک‌تابع اجازه می‌دهد یک entity به‌صورت **idempotent** و فقط در صورت نبودِ
 * جدول/ستون، از روی همان متادیتای entity ساخته شود؛ یعنی اسکیمای ساخته‌شده همیشه
 * با تعریف entity هم‌تراز است و نیازی به نگهداری DDL دستی ندارد.
 *
 * ⚠️ ماژول‌های باشگاه مشتریان (کمپین، تولد، ترمیم) یک ریشهٔ جدا هم دارند:
 * چند ستون در فایل‌های `sql/` نام snake_case داشتند ولی روی property بدون
 * `name` تعریف شده بودند، پس TypeORM ستون را camelCase می‌خواند
 * (`isDefault`/`fullName`/`messageIds`) و MySQL خطای `ER_BAD_FIELD_ERROR`
 * می‌داد — که `AllExceptionsFilter` آن را به **۵۰۳** تبدیل می‌کرد (همان
 * خطای گزارش‌شدهٔ «مرکز پیامک باشگاه»). `reconcileColumn` همین ستون‌های
 * قدیمیِ camelCase را idempotent به نام درست تغییر می‌دهد تا هیچ نصب
 * موجودی (توسعه یا production) داده از دست ندهد.
 */
import {
  DataSource,
  EntityTarget,
  ObjectLiteral,
  QueryRunner,
  Table,
} from 'typeorm';

export interface TableSchemaReport {
  /** نام جدولی که بررسی/ساخته شد */
  table: string;
  /** آیا جدول از نو ساخته شد؟ */
  created: boolean;
  /** ستون‌هایی که به جدول موجود اضافه شدند */
  addedColumns: string[];
  /** ستون‌هایی که نامشان به نام درستِ entity تغییر کرد (`از ← به`) */
  renamedColumns: string[];
  /** خطاهایی که مانع اجرای کامل گارد شدند (بدون شکست‌دادن فرایند) */
  warnings: string[];
}

/**
 * ستونِ موجود را به نام درست تغییر می‌دهد، فقط اگر نام قدیمی وجود داشته باشد و
 * نام جدید نه. این کار «تغییر نام» است نه «ساخت مجدد»: داده‌ها حفظ می‌شوند.
 */
async function renameExistingColumn(
  queryRunner: QueryRunner,
  table: Table,
  current: Table,
  from: string,
  to: string,
): Promise<boolean> {
  const currentColumn = current.columns.find(column => column.name === from);
  // ستون قدیمی وجود ندارد → کاری لازم نیست. `false` برمی‌گردانیم تا گزارش
  // «تغییر نام» الکی ثبت نشود (اگر rename را گزارش کنیم ولی انجام نشده
  // باشد، اپراتور دنبال باگی می‌گردد که وجود ندارد).
  if (!currentColumn) return false;

  const targetColumn = table.columns.find(column => column.name === to);
  if (!targetColumn) {
    throw new Error(
      `ستون مقصد «${to}» در entity جدول «${table.name}» تعریف نشده است`,
    );
  }

  // هر دو ستون موجودند (مثلاً یک گاردِ دیگر ستون مقصد را پیش‌تر ساخته).
  // `RENAME COLUMN` در این حالت با «Duplicate column name» شکست می‌خورد؛
  // به‌جای خطای تکراری در هر بوت، یک warning روشن می‌دهیم که اپراتور بداند
  // دادهٔ ستون قدیمی هنوز به ستون جدید منتقل نشده است.
  if (current.columns.some(column => column.name === to)) {
    throw new Error(
      `ستون‌های «${from}» و «${to}» هر دو در جدول «${table.name}» موجودند؛ ` +
        `تغییر نام ممکن نشد و دادهٔ «${from}» به «${to}» منتقل نشده است.`,
    );
  }

  try {
    await queryRunner.renameColumn(table.name, from, targetColumn);
    return true;
  } catch (error) {
    // MySQL با ALTER TABLE RENAME COLUMN هم انجام می‌دهد؛ بعضی درایورهای
    // SQLite در rename ستونِ شامل قید، جدول را بازسازی می‌کنند. اگر درایور
    // نتوانست، همان نام قدیمی می‌ماند و ادامهٔ گارد متوقف نمی‌شود.
    throw new Error(
      `تغییر نام ستون «${from}» به «${to}» در «${table.name}» ناموفق بود: ${describeError(error)}`,
    );
  }
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * جدول را (در صورت نبود) می‌سازد و ستون‌های جاماندهٔ یک جدول موجود را اضافه
 * می‌کند. هیچ‌گاه برای ستون‌های موجود تغییری ایجاد نمی‌کند و اگر افزودن ستونی
 * ممکن نبود (مثلاً ستون NOT NULL بدون مقدار پیش‌فرض روی جدول پُر) آن را به‌صورت
 * warning گزارش می‌دهد تا بوت سرویس شکست نخورد.
 *
 * `renames` نقشهٔ «نام قدیمی ← نام جدید» برای ستون‌هایی است که در نسخه‌های
 * قبلی با نام دیگری ساخته شده‌اند (جزئیات در توضیح بالای فایل).
 */
export async function ensureTableSchema(
  queryRunner: QueryRunner,
  table: Table,
  renames: Record<string, string> = {},
  only: 'tables' | 'columns' | undefined = undefined,
): Promise<TableSchemaReport> {
  const warnings: string[] = [];
  const renamedColumns: string[] = [];
  const existing = await queryRunner.getTable(table.name);

  if (!existing) {
    // فاز «ستون‌ها»: جدول را نمی‌سازیم (در فازِ جدول‌ها ساخته شده)؛ فقط
    // گزارش می‌دهیم تا اگر واقعاً جا مانده باشد، اپراتور بفهمد.
    if (only === 'columns') {
      warnings.push(
        `جدول «${table.name}» وجود ندارد و در فاز ساخت جدول هم ساخته نشد`,
      );
      return {
        table: table.name,
        created: false,
        addedColumns: [],
        renamedColumns,
        warnings,
      };
    }

    // `ifNotExists = true` تا بالا آمدن هم‌زمان چند نمونه (instance) از سرویس
    // خطای «table already exists» تولید نکند.
    await queryRunner.createTable(table, true);
    return {
      table: table.name,
      created: true,
      addedColumns: [],
      renamedColumns,
      warnings,
    };
  }

  // فاز «جداول»: جدول از قبل هست → کاری با ستون‌ها نداریم.
  if (only === 'tables') {
    return {
      table: table.name,
      created: false,
      addedColumns: [],
      renamedColumns,
      warnings,
    };
  }

  // ۱) تغییر نام ستون‌های قدیمی — پیش از محاسبهٔ ستون‌های جامانده، تا ستونی که
  //    فقط نامش عوض شده به‌اشتباه «جامانده» شمرده نشود.
  for (const [from, to] of Object.entries(renames)) {
    try {
      const renamed = await renameExistingColumn(
        queryRunner,
        table,
        existing,
        from,
        to,
      );
      if (renamed) renamedColumns.push(`${from} ← ${to}`);
    } catch (error) {
      warnings.push(describeError(error));
    }
  }

  // ۲) ستون‌های جامانده را روی وضعیت به‌روز جدول حساب کن (پس از تغییر نام).
  const refreshed = await queryRunner.getTable(table.name);
  const existingColumns = new Set(
    (refreshed ?? existing).columns.map(column => column.name),
  );
  const missingColumns = table.columns.filter(
    column => !existingColumns.has(column.name),
  );
  const addedColumns: string[] = [];

  for (const column of missingColumns) {
    try {
      await queryRunner.addColumn(table.name, column);
      addedColumns.push(column.name);
    } catch (error) {
      warnings.push(
        `افزودن ستون «${column.name}» به جدول «${table.name}» ناموفق بود: ${describeError(error)}`,
      );
    }
  }

  return {
    table: table.name,
    created: false,
    addedColumns,
    renamedColumns,
    warnings,
  };
}

/** گزینه‌های بازسازی یک entity. */
export interface EntitySchemaOptions {
  /** نقشهٔ «نام ستونِ فعلی در دیتابیس ← نام درست در entity» */
  renames?: Record<string, string>;
  /**
   * کدام فاز اجرا شود؟ (پیش‌فرض: هر دو)
   *
   * چرا لازم است؟ گارد سراسری دو فازی کار می‌کند:
   *   ۱) `tables`   — اول **اسکلِت** همهٔ جدول‌های ناموجود، با ترتیب FOREIGN KEY
   *   ۲) `columns`  — بعد افزودن ستون‌های جامانده به جدول‌های موجود
   *
   * اگر ستون‌گذاری با ساخت جدول‌ها قاطی شود، `ALTER TABLE` روی جدولی که
   * فرزندانش به جدولِ هنوزساخته‌نشده FK دارند ممکن است شکست بخورد (درایور
   * SQLite هنگام بازسازی جدول، سلسلهٔ FK را دنبال می‌کند و
   * «no such table» می‌دهد). فازبندی این حالت را غیرممکن می‌کند.
   */
  only?: 'tables' | 'columns';
}

/**
 * نسخهٔ سطح‌بالا: جدولِ متناظر با یک entity را از روی متادیتای TypeORM می‌سازد.
 * اگر جدول کامل باشد، فقط یک پرس‌وجوی سبک روی اسکیمای پایگاه داده انجام می‌شود.
 */
export async function ensureEntitySchema(
  dataSource: DataSource,
  entity: EntityTarget<ObjectLiteral>,
  options: EntitySchemaOptions = {},
): Promise<TableSchemaReport> {
  const metadata = dataSource.getMetadata(entity);
  const table = Table.create(metadata, dataSource.driver);
  const queryRunner = dataSource.createQueryRunner();

  try {
    await queryRunner.connect();
    return await ensureTableSchema(
      queryRunner,
      table,
      options.renames ?? {},
      options.only,
    );
  } finally {
    await queryRunner.release();
  }
}

/** شکاف اسکیمای یک جدول در برابر تعریف entity — فقط گزارش، بدون هیچ DDL. */
export interface SchemaGap {
  table: string;
  /** ستون‌هایی که entity می‌خواهد ولی در دیتابیس نیستند (جدولِ ناقص = همه) */
  missingColumns: string[];
}

/**
 * بازرسی **فقط‌خواندنی**: چه جدول/ستونی واقعاً جا افتاده است؟
 *
 * با `ensureEntitySchema` فرق دارد: هیچ DDL اجرا نمی‌کند و هیچ‌گاه throw
 * نمی‌کند (اگر جدول/متادیتا پیدا نشد، همان را به‌صورت گزارش برمی‌گرداند).
 * برای وقتی است که `ENABLE_SCHEMA_MUTATIONS=false` است و فقط می‌خواهیم
 * به اپراتور بگوییم «کدام فایل sql/ را باید دستی اجرا کنی».
 */
export async function inspectEntitySchema(
  dataSource: DataSource,
  entity: EntityTarget<ObjectLiteral>,
): Promise<SchemaGap | null> {
  let table: Table;
  try {
    table = Table.create(dataSource.getMetadata(entity), dataSource.driver);
  } catch {
    // entity در DataSource ثبت نشده → گزارشش نمی‌کنیم (کد اصلاً به آن دسترسی ندارد).
    return null;
  }

  const queryRunner = dataSource.createQueryRunner();
  try {
    await queryRunner.connect();
    const existing = await queryRunner.getTable(table.name);
    if (!existing) {
      return {
        table: table.name,
        missingColumns: table.columns.map(column => column.name),
      };
    }

    const present = new Set(existing.columns.map(column => column.name));
    const missingColumns = table.columns
      .filter(column => !present.has(column.name))
      .map(column => column.name);

    return missingColumns.length > 0
      ? { table: table.name, missingColumns }
      : null;
  } catch {
    // بازرسی هم ناموفق شد (مثلاً دسترسی به information_schema نیست)؛
    // خطا را گزارش نمی‌کنیم چون این تابع هرگز نباید مانع بوت شود.
    return null;
  } finally {
    await queryRunner.release();
  }
}
