-- محدودکردن کد تخفیف به پلن‌های مشخص
--
-- مسئله: قبل از این، یک کد تخفیف فقط می‌توانست بگوید «برای اشتراک پیامکی»
-- یا «برای صفحهٔ اختصاصی». حالا ادمین می‌تواند بگوید «فقط برای پلن ۵۹
-- هزار تومانی» و همان کد روی پلن‌های دیگر خطای روشن می‌دهد.
--
-- ستون `applicable_plan_ids` فهرست JSON شناسهٔ پلن‌هاست:
--   • NULL یا '[]' → همهٔ پلن‌های آن کاربرد (رفتار کدهای قدیمی)
--   • '["<uuid>"]' → فقط همان پلن‌ها
--
-- ⚠️ چرا JSON و نه جدول واسط؟
--   فهرست حداکثر ۵۰ شناسه است، همیشه با خود کد خوانده و نوشته می‌شود و
--   هیچ‌وقت جدا کوئری نمی‌شود؛ جدول واسط اینجا فقط پیچیدگی و join اضافه
--   می‌کرد. اگر روزی لازم شد «همهٔ کدهای یک پلن» را مستقیم بگیریم،
--   MySQL 8 با `JSON_CONTAINS` جواب می‌دهد.
--
-- ────────────────────────────────────────────────────────────────────────────
-- این فایل نسخهٔ **بی‌خطر برای اجرای مکرر** است. نسخهٔ قبلی یک
-- `ALTER TABLE ... ADD COLUMN` خالی بود و در دو حالت واقعی می‌شکست:
--
--   ۱. اگر `public_page_discounts` هنوز ساخته نشده بود  → ERROR 1146
--   ۲. اگر ستون از قبل بود (اجرای دوم)                  → ERROR 1060
--
-- هر دو خطا در میانهٔ اسکریپت اجرا را متوقف می‌کرد و اپراتور فکر می‌کرد
-- «مهاجرت شکست خورد»، در حالی که هیچ کاری لازم نبود.
--
-- اکنون هر تغییر فقط وقتی اعمال می‌شود که واقعاً لازم باشد، و به‌جای خطا
-- پیام وضعیت چاپ می‌کند. اجرای دوباره بی‌خطر است.
-- ────────────────────────────────────────────────────────────────────────────

-- ۱) جدول پایه باید وجود داشته باشد؛ اگر نیست، این فایل کاری نمی‌کند و
--    صریح می‌گوید چه باید کرد (به‌جای ERROR 1146 گنگ).
SET @base_table_exists := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
);

SET @base_missing_msg := CONCAT(
  'public_page_discounts وجود ندارد — اول sql/public-page-discounts.sql را اجرا کنید.'
);

-- ۲) افزودن ستون، فقط اگر جدول هست و ستون نیست.
SET @has_plan_col := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'public_page_discounts'
    AND COLUMN_NAME = 'applicable_plan_ids'
);

SET @sql_add_plan_col := IF(
  @base_table_exists = 0,
  'SELECT @base_missing_msg AS وضعیت',
  IF(
    @has_plan_col = 0,
    'ALTER TABLE public_page_discounts ADD COLUMN applicable_plan_ids JSON NULL AFTER applicable_to',
    'SELECT ''ستون applicable_plan_ids از قبل وجود دارد — نیازی به تغییر نیست.'' AS وضعیت'
  )
);

PREPARE stmt_add_plan_col FROM @sql_add_plan_col;
EXECUTE stmt_add_plan_col;
DEALLOCATE PREPARE stmt_add_plan_col;

-- ⚠️ عمداً هیچ ایندکسی روی این ستون ساخته نمی‌شود:
--   ۱. `public_page_discounts` جدول کوچکی است (کدهای تخفیف یک سالن‌ها)،
--      پس full scan معنی‌دار است.
--   ۲. multi-valued index روی JSON فقط در MySQL 8.0.17+ هست و نسخهٔ
--      سرور در این مخزن پین نشده؛ اگر روی 5.7 یا 8.0.16 اجرا شود،
--      این فایل fail می‌کرد و deploy می‌شکست — به‌خاطر بهینه‌سازی‌ای که
--      هیچ‌وقت لازم نمی‌شد.

-- ۳) گزارش نهایی — همیشه اجرا می‌شود، حتی اگر تغییری لازم نبود.
SELECT
  'applicable_plan_ids' AS ستون,
  IF(
    (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'public_page_discounts'
        AND COLUMN_NAME = 'applicable_plan_ids') > 0,
    'OK',
    'MISSING'
  ) AS وضعیت;
