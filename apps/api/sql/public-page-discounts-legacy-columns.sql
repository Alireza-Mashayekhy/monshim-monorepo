-- مهاجرت ستون‌های جاماندهٔ جدول‌های *قدیمی* کد تخفیف
--
-- ## چرا لازم است
--
-- `CREATE TABLE IF NOT EXISTS` روی جدولی که از قبل وجود دارد **هیچ ستونی اضافه
-- نمی‌کند**. پس دیتابیسی که `public_page_discounts` را با شکل قدیمی ساخته،
-- حتی با اجرای دوبارهٔ `public-page-discounts.sql` هم ستون‌های تازه را نمی‌گیرد.
-- نتیجه، همان ۵۰۳ production است:
--
--   QueryFailedError: Unknown column 'PublicPageDiscount.expires_at' in 'field list'
--   GET /api/admin/public-page/discounts → 503
--
-- ستون `applicable_plan_ids` مسیر اختصاصی خودش را دارد
-- (`public-page-discount-plan-scope.sql`)؛ این فایل بقیهٔ ستون‌های entity را
-- پوشش می‌دهد تا باگ «ستون بعدی» تکرار نشود:
--
--   public_page_discounts : applicable_to، max_total_uses، max_uses_per_user،
--                           used_count، expires_at
--   discount_usages       : purpose، payment_id، discount_amount
--
-- (`starts_at` فایل گارددار خودش را دارد: public-page-discount-starts-at-migration.sql)
--
-- ## نوع/نال‌پذیری/default
--
-- دقیقاً همان چیزی که در `public-page-discounts.sql` و در entity آمده است
-- (`PublicPageDiscount` / `PublicPageDiscountUsage`) — تا اسکیمای دیتابیس
-- تعمیرشده با نصب تازه یکی شود:
--
--   applicable_to      VARCHAR(20) NOT NULL DEFAULT 'PUBLIC_PAGE'
--   max_total_uses     INT UNSIGNED NULL DEFAULT NULL
--   max_uses_per_user  INT UNSIGNED NULL DEFAULT NULL
--   used_count         INT UNSIGNED NOT NULL DEFAULT 0
--   expires_at         DATETIME(6) NULL DEFAULT NULL
--   purpose            VARCHAR(20) NOT NULL
--   payment_id         CHAR(36) NULL DEFAULT NULL
--   discount_amount    INT UNSIGNED NOT NULL
--
-- ## چرا امن است
--
--   • کاملاً **افزودنی**: هیچ `DROP`/`RENAME`/بازسازی/`UPDATE` ندارد؛
--     هیچ ردیفی خوانده یا تغییر داده نمی‌شود.
--   • **idempotent**: هر دستور داخل گارد `INFORMATION_SCHEMA` است؛ اگر ستون
--     واقعاً باشد `SELECT 1` اجرا می‌شود و هیچ تغییری رخ نمی‌دهد.
--   • اگر جدول نباشد، این فایل کاری نمی‌کند (فقط یادداشت چاپ می‌شود)؛ ساخت
--     جدول کار `public-page-discounts.sql` است.
--   • ستون‌های `NOT NULL` بدون default فقط روی جدولی که **تازه** این ستون را
--     می‌گیرد معنی دارند؛ MySQL برای ردیف‌های موجود مقدار ضمنی ایمن
--     (`''`/`0`) می‌گذارد — همان رفتاری که `ADD COLUMN` استاندارد دارد.
--
-- اجرای دستی در production (اختیاری؛ runner خودش اجرا می‌کند):
--   mysql -u USER -p monshim < apps/api/sql/public-page-discounts-legacy-columns.sql

-- ─────────────────────── public_page_discounts ───────────────────────

-- ۱) applicable_to — کدهای قدیمی «همیشه صفحهٔ اختصاصی» بودند، پس همین
--    پیش‌فرض entity برای ردیف‌های موجود درست است.
SET @public_page_discounts_applicable_to_sql = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'),
  IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
        AND COLUMN_NAME = 'applicable_to'),
    'SELECT 1',
    'ALTER TABLE public_page_discounts ADD COLUMN applicable_to VARCHAR(20) NOT NULL DEFAULT ''PUBLIC_PAGE'''
  ),
  'SELECT 1'
);
PREPARE public_page_discounts_applicable_to_migration FROM @public_page_discounts_applicable_to_sql;
EXECUTE public_page_discounts_applicable_to_migration;
DEALLOCATE PREPARE public_page_discounts_applicable_to_migration;

-- ۲) max_total_uses — NULL یعنی نامحدود (رفتار کدهای قدیمی).
SET @public_page_discounts_max_total_uses_sql = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'),
  IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
        AND COLUMN_NAME = 'max_total_uses'),
    'SELECT 1',
    'ALTER TABLE public_page_discounts ADD COLUMN max_total_uses INT UNSIGNED NULL DEFAULT NULL'
  ),
  'SELECT 1'
);
PREPARE public_page_discounts_max_total_uses_migration FROM @public_page_discounts_max_total_uses_sql;
EXECUTE public_page_discounts_max_total_uses_migration;
DEALLOCATE PREPARE public_page_discounts_max_total_uses_migration;

-- ۳) max_uses_per_user — همان منطق.
SET @public_page_discounts_max_uses_per_user_sql = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'),
  IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
        AND COLUMN_NAME = 'max_uses_per_user'),
    'SELECT 1',
    'ALTER TABLE public_page_discounts ADD COLUMN max_uses_per_user INT UNSIGNED NULL DEFAULT NULL'
  ),
  'SELECT 1'
);
PREPARE public_page_discounts_max_uses_per_user_migration FROM @public_page_discounts_max_uses_per_user_sql;
EXECUTE public_page_discounts_max_uses_per_user_migration;
DEALLOCATE PREPARE public_page_discounts_max_uses_per_user_migration;

-- ۴) used_count — شمارندهٔ آینه‌ای؛ ۰ برای ردیف‌های موجود بی‌خطر است چون
--    منبع حقیقت سهمیه `discount_usages` است.
SET @public_page_discounts_used_count_sql = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'),
  IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
        AND COLUMN_NAME = 'used_count'),
    'SELECT 1',
    'ALTER TABLE public_page_discounts ADD COLUMN used_count INT UNSIGNED NOT NULL DEFAULT 0'
  ),
  'SELECT 1'
);
PREPARE public_page_discounts_used_count_migration FROM @public_page_discounts_used_count_sql;
EXECUTE public_page_discounts_used_count_migration;
DEALLOCATE PREPARE public_page_discounts_used_count_migration;

-- ۵) expires_at — NULL یعنی بدون انقضا (رفتار کدهای قدیمی).
SET @public_page_discounts_expires_at_sql = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'),
  IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
        AND COLUMN_NAME = 'expires_at'),
    'SELECT 1',
    'ALTER TABLE public_page_discounts ADD COLUMN expires_at DATETIME(6) NULL DEFAULT NULL'
  ),
  'SELECT 1'
);
PREPARE public_page_discounts_expires_at_migration FROM @public_page_discounts_expires_at_sql;
EXECUTE public_page_discounts_expires_at_migration;
DEALLOCATE PREPARE public_page_discounts_expires_at_migration;

-- ──────────────────────── discount_usages ────────────────────────

-- ۶) purpose — مصرف‌های موجود «صفحهٔ اختصاصی» بوده‌اند (رفتار ردیف‌های قدیمی).
SET @discount_usages_purpose_sql = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'),
  IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'
        AND COLUMN_NAME = 'purpose'),
    'SELECT 1',
    'ALTER TABLE discount_usages ADD COLUMN purpose VARCHAR(20) NOT NULL DEFAULT ''PUBLIC_PAGE'''
  ),
  'SELECT 1'
);
PREPARE discount_usages_purpose_migration FROM @discount_usages_purpose_sql;
EXECUTE discount_usages_purpose_migration;
DEALLOCATE PREPARE discount_usages_purpose_migration;

-- ۷) payment_id — کلید یکتای idempotency؛ NULL یعنی «مصرف بدون پرداخت
--    ثبت‌شده» که رفتار قبلی است. ایندکس یکتا را گارد بوت نمی‌سازد و این فایل هم
--    عمداً نمی‌سازد (روی دادهٔ موجود ممکن است تکراری باشد و ALTER شکست بخورد).
SET @discount_usages_payment_id_sql = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'),
  IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'
        AND COLUMN_NAME = 'payment_id'),
    'SELECT 1',
    'ALTER TABLE discount_usages ADD COLUMN payment_id CHAR(36) NULL DEFAULT NULL'
  ),
  'SELECT 1'
);
PREPARE discount_usages_payment_id_migration FROM @discount_usages_payment_id_sql;
EXECUTE discount_usages_payment_id_migration;
DEALLOCATE PREPARE discount_usages_payment_id_migration;

-- ۸) discount_amount — مبلغ تخفیف؛ ستون اصلی محاسبه است.
SET @discount_usages_discount_amount_sql = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'),
  IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'
        AND COLUMN_NAME = 'discount_amount'),
    'SELECT 1',
    'ALTER TABLE discount_usages ADD COLUMN discount_amount INT UNSIGNED NOT NULL DEFAULT 0'
  ),
  'SELECT 1'
);
PREPARE discount_usages_discount_amount_migration FROM @discount_usages_discount_amount_sql;
EXECUTE discount_usages_discount_amount_migration;
DEALLOCATE PREPARE discount_usages_discount_amount_migration;

