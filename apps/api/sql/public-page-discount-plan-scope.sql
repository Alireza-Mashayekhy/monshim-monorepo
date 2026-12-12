-- محدودکردن کد تخفیف به پلن‌های مشخص — مهاجرت جدول‌های قدیمی
--
-- مسئله: قبل از این، یک کد تخفیف فقط می‌توانست بگوید «برای اشتراک پیامکی»
-- یا «برای صفحهٔ اختصاصی». حالا ادمین می‌تواند بگوید «فقط برای پلن ۵۹
-- هزار تومانی» و همان کد روی پلن‌های دیگر خطای روشن می‌دهد.
--
-- ستون `applicable_plan_ids` فهرست JSON شناسهٔ پلن‌هاست:
--   • NULL یا '[]' → همهٔ پلن‌های آن کاربرد (رفتار کدهای قدیمی)
--   • '["<uuid>"]' → فقط همان پلن‌ها
--
-- ⚠️ چرا این فایل هنوز لازم است، در حالی که `public-page-discounts.sql`
-- هم همین ستون را در `CREATE TABLE` دارد؟
--   `CREATE TABLE IF NOT EXISTS` روی جدولی که **از قبل وجود دارد** هیچ
--   کاری نمی‌کند. پس دیتابیسی که جدولش را پیش از افزوده‌شدن این ستون
--   ساخته (و `public-page-discounts.sql` را دوباره اجرا کرده) هنوز این
--   ستون را ندارد. اگر این فایل اجرا نشود:
--
--     QueryFailedError: Unknown column 'PublicPageDiscount.applicable_plan_ids'
--     → HTTP 503 روی GET /api/admin/public-page/discounts
--
--   دقیقاً همین اتفاق در production افتاد، چون اجراکنندهٔ مهاجرت
--   (`scripts/apply-migrations.js`) بعد از دیدن متن `CREATE TABLE`
--   فرض می‌کرد ستون ساخته شده و این فایل را skip می‌کرد. آن باگ در
--   runner رفع شد (تصمیم‌ها از INFORMATION_SCHEMA خوانده می‌شوند).
--
-- ⚠️ چرا JSON و نه جدول واسط؟
--   فهرست حداکثر ۵۰ شناسه است، همیشه با خود کد خوانده و نوشته می‌شود و
--   هیچ‌وقت جدا کوئری نمی‌شود؛ جدول واسط اینجا فقط پیچیدگی و join اضافه
--   می‌کرد. اگر روزی لازم شد «همهٔ کدهای یک پلن» را مستقیم بگیریم،
--   MySQL 8 با `JSON_CONTAINS` جواب می‌دهد.
--
-- ── idempotent است و روی دادهٔ موجود هیچ اثری ندارد ──
--   • ستون از قبل هست            → `SELECT 1` (هیچ تغییری)
--   • جدول `public_page_discounts` نیست → یادداشت چاپ می‌شود، بدون خطا
--     (اول `public-page-discounts.sql` را اجرا کنید)
--   • ستون نیست                  → `ALTER TABLE ... ADD COLUMN` دقیقاً با
--     همان تعریف entity: `JSON`, `NULL`, بدون default
--   • `DROP`/`RENAME`/بازسازی    → ندارد؛ هیچ ردیفی دست نمی‌خورد
--
-- نوع/نال‌پذیری/default با `PublicPageDiscount.applicablePlanIds`
-- (`@Column({ name: 'applicable_plan_ids', type: 'json', nullable: true })`)
-- و با تعریف همین ستون در `public-page-discounts.sql` یکی است:
--   `applicable_plan_ids JSON NULL`
--
-- اجرای دستی در production (اختیاری؛ runner خودش اجرا می‌کند):
--   mysql -u USER -p monshim < apps/api/sql/public-page-discount-plan-scope.sql

SET @ppd_scope_sql = IF(
  EXISTS(
    SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
  ),
  IF(
    EXISTS(
      SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'public_page_discounts'
        AND COLUMN_NAME = 'applicable_plan_ids'
    ),
    -- ستون هست: هیچ تغییری لازم نیست (اجرای دوباره امن است).
    'SELECT 1',
    IF(
      EXISTS(
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE()
          AND TABLE_NAME = 'public_page_discounts'
          AND COLUMN_NAME = 'applicable_to'
      ),
      -- جای ستون را کنار `applicable_to` نگه می‌داریم تا اسکیمای دیتابیس
      -- قدیمی با جدول تازه‌ساخته (که همین ترتیب را دارد) یکی شود.
      'ALTER TABLE public_page_discounts
         ADD COLUMN applicable_plan_ids JSON NULL AFTER applicable_to',
      'ALTER TABLE public_page_discounts
         ADD COLUMN applicable_plan_ids JSON NULL'
    )
  ),
  -- جدول نیست: این فایل کاری برای انجام ندارد. به‌جای خطای مبهم،
  -- یادداشت روشن چاپ می‌شود؛ ساخت جدول کار `public-page-discounts.sql` است.
  'SELECT ''public_page_discounts exists? no — run public-page-discounts.sql first'' AS note'
);
PREPARE ppd_scope_migration FROM @ppd_scope_sql;
EXECUTE ppd_scope_migration;
DEALLOCATE PREPARE ppd_scope_migration;

-- ⚠️ عمداً هیچ ایندکسی روی این ستون ساخته نمی‌شود:
--   ۱. `public_page_discounts` جدول کوچکی است (کدهای تخفیف یک سالن‌ها)،
--      پس full scan معنی‌دار است.
--   ۲. multi-valued index روی JSON فقط در MySQL 8.0.17+ هست و نسخهٔ
--      سرور در این مخزن پین نشده؛ اگر روی 5.7 یا 8.0.16 اجرا شود،
--      این فایل fail می‌کرد و deploy می‌شکست — به‌خاطر بهینه‌سازی‌ای که
--      هیچ‌وقت لازم نمی‌شد.
