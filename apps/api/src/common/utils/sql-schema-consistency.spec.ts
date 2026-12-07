import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * سازگاری فایل‌های `sql/` با هم و با نام واقعی جدول‌ها.
 *
 * ────────────────────────────────────────────────────────────────────────────
 * 🐞 باگ واقعی که این تست را لازم کرد
 *
 * روی سرور production، اجرای `sql/club-sms-campaigns.sql` شکست خورد:
 *
 *   ERROR 1824 (HY000): Failed to open the referenced table 'barber_profiles'
 *
 * جدول واقعی `barber_profile` است (مفرد) — همان نامی که
 * `PRE-DEPLOY-CHECK.sql` هفت بار و `public-page.sql` در `ALTER TABLE` استفاده
 * می‌کند. سه فایل دیگر از نام جمع استفاده می‌کردند.
 *
 * چون MySQL کل `CREATE TABLE` را با این خطا رد می‌کند، جدول مدنظر **هرگز**
 * ساخته نمی‌شد و قابلیت مربوطه بی‌صدا از کار می‌افتاد.
 *
 * کد TypeORM این ماجرا را پنهان کرده بود: `BarberProfile` دکوریتور
 * `@Entity()` بدون نام دارد، پس TypeORM نام جدول را به روش نام‌گذاری پیش‌فرض
 * (کمل‌کیس → snake_case) می‌سازد و در کوئری‌های ORM هیچ رشتهٔ SQL دستی با
 * نام جدول نوشته نمی‌شود. فقط فایل‌های DDL و چند کوئری خام، نام را صریح
 * می‌نویسند — و همان‌جا بود که دو نام مختلف به وجود آمد.
 * ────────────────────────────────────────────────────────────────────────────
 */
describe('سازگاری اسکیمای فایل‌های sql/', () => {
  const sqlDir = join(process.cwd(), 'sql');
  const sqlFiles = readdirSync(sqlDir).filter(file => file.endsWith('.sql'));

  const read = (file: string) => readFileSync(join(sqlDir, file), 'utf8');

  /**
   * SQL بدون کامنت‌ها.
   *
   * ⚠️ حیاتی است: توضیحات همین فایل‌ها عمداً نام غلط قدیمی
   * (`barber_profiles`) و پیام خطای MySQL را **نقل قول** می‌کنند تا کسی
   * دوباره اشتباه نکند. اگر کامنت‌ها حذف نشوند، خودِ توضیح به‌عنوان
   * «ارجاع معلق» شناسایی می‌شود و تست برای چیز سالمی قرمز می‌شود.
   */
  const readSqlOnly = (file: string) =>
    read(file)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/--[^\n]*/g, '')
      .replace(/^\s*#[^\n]*/gm, '');

  /** همهٔ فایل‌ها، به‌جز بررسی‌های فقط-خواندنی و مهاجرت‌های یک‌باره. */
  const ddlFiles = sqlFiles.filter(
    file => !['PRE-DEPLOY-CHECK.sql'].includes(file),
  );

  it('هیچ فایلی جدول barber_profiles (جمع) را ارجاع نمی‌دهد', () => {
    // نام صحیح: `barber_profile` — مفرد. مسیر: entity بدون نام + نام‌گذاری
    // پیش‌فرض TypeORM، تأییدشده با PRE-DEPLOY-CHECK.sql و بکاپ production.
    //
    // `PRE-DEPLOY-CHECK.sql` عمداً استثناست: وظیفهٔ آن دقیقاً بررسی این است
    // که جدول جمع **وجود نداشته باشد** — پس باید نامش را بنویسد.
    const offenders = sqlFiles
      .filter(file => file !== 'PRE-DEPLOY-CHECK.sql')
      .filter(file => /\bbarber_profiles\b/.test(readSqlOnly(file)));

    expect(offenders).toEqual([]);
  });

  it('هر FOREIGN KEY به یک جدول شناخته‌شده اشاره می‌کند', () => {
    /**
     * جدول‌هایی که خارج از `sql/` ساخته می‌شوند (با synchronize یا
     * فایل مهاجرت جدا). اگر نامی اینجا نیست و هیچ فایل `sql/`ی آن را با
     * CREATE TABLE نمی‌سازد، اجرای فایل روی دیتابیس تازه با ERROR 1824
     * شکست می‌خورد.
     */
    const preExistingTables = new Set([
      'users',
      'barber_profile',
      'user_subscriptions',
      'subscription_plans',
      'bookings',
      'services',
    ]);

    const createdBySql = new Set<string>();
    for (const file of ddlFiles) {
      const source = readSqlOnly(file);
      const pattern = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?/gi;
      for (const match of source.matchAll(pattern)) {
        createdBySql.add(match[1].toLowerCase());
      }
    }

    const danglingRefs: string[] = [];
    for (const file of ddlFiles) {
      const source = readSqlOnly(file);
      const pattern = /REFERENCES\s+`?(\w+)`?/gi;
      for (const match of source.matchAll(pattern)) {
        const target = match[1].toLowerCase();
        if (!createdBySql.has(target) && !preExistingTables.has(target)) {
          danglingRefs.push(`${file} → ${target}`);
        }
      }
    }

    // پیام خطا عمداً خودِ ارجاع‌های معلق را نشان می‌دهد تا رفعش آسان باشد.
    expect(danglingRefs).toEqual([]);
  });

  it('جدول club_sms_campaigns در جایی از sql/ با CREATE ساخته می‌شود', () => {
    // باگ ۵۰۳: این جدول از هیچ entity دیگری قابل استنتاج نبود و فقط با
    // synchronize (که در production خاموش است) ساخته می‌شد.
    const created = ddlFiles.some(file =>
      /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?club_sms_campaigns`?/i.test(
        readSqlOnly(file),
      ),
    );

    expect(created).toBe(true);
  });

  it('ستون‌هایی که sql/ به آن‌ها ALTER می‌زند در همان CREATE وجود دارند', () => {
    /**
     * `public-page-discount-plan-scope.sql` روی `applicable_to` کار می‌کند
     * (`AFTER applicable_to`). اگر آن ستون در CREATE پایه نبود، خطای
     * «Unknown column» می‌داد — همان چیزی که روی سرور رخ داد، چون آن
     * دیتابیس از نسخهٔ قدیمی‌تر restore شده بود.
     */
    const base = read('public-page-discounts.sql');
    const migration = read('public-page-discount-plan-scope.sql');

    const modifiedTable = /ALTER\s+TABLE\s+`?(\w+)`?/i.exec(migration)?.[1];
    expect(modifiedTable).toBe('public_page_discounts');

    const afterColumn = /AFTER\s+`?(\w+)`?/i.exec(migration)?.[1];
    expect(afterColumn).toBe('applicable_to');

    // ستون مرجع باید در CREATE پایه تعریف شده باشد.
    expect(base).toMatch(new RegExp(`\\b${afterColumn}\\b\\s+VARCHAR`, 'i'));
  });

  it('مهاجرت‌ها تکرارپذیرند (اجرای دوباره خطا نمی‌دهد)', () => {
    // مهاجرت‌های کهنه فقط `ALTER TABLE ... ADD COLUMN` خالی داشتند و در
    // اجرای دوم با ERROR 1060 (Duplicate column) می‌شکستند. حالا باید
    // وجود جدول و ستون را از INFORMATION_SCHEMA چک کنند.
    const repeatable = [
      'public-page-discount-plan-scope.sql',
      'club-automatic-sms.sql',
    ];

    for (const file of repeatable) {
      const source = readSqlOnly(file);
      expect({
        file,
        guarded: /INFORMATION_SCHEMA\.(COLUMNS|TABLES|TABLE_CONSTRAINTS)/.test(
          source,
        ),
      }).toEqual({ file, guarded: true });
    }
  });

  it('هر فایل DDL حداقل یک دستور قابل اجرا دارد و کامنت‌زده نیست', () => {
    for (const file of ddlFiles) {
      const stripped = readSqlOnly(file);
      expect({
        file,
        hasStatement: /\b(CREATE|ALTER|INSERT)\b/i.test(stripped),
      }).toEqual({ file, hasStatement: true });
    }
  });
});
