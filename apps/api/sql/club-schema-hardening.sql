-- ترمیم سازگارِ schema باشگاه مشتریان برای نصب‌هایی که گارد DDL خاموش است.
--
-- در نسخه‌های قدیمی، این دو ستون ممکن است با نام camelCase ساخته شده باشند؛
-- در برخی دیتابیس‌ها نیز ستون snake_case قبلاً اضافه شده ولی دادهٔ ستون قدیمی
-- هنوز منتقل نشده است. این migration داده‌ها را حفظ/کپی می‌کند و در حالت نبود
-- هر دو نام، ستون مورد انتظار entity را اضافه می‌کند.
--
-- پیش‌نیاز: اجرای club-customers.sql و club-sms-campaigns.sql.

-- customer_groups.is_default
SET @club_group_column_sql = CASE
  WHEN EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'customer_groups'
      AND COLUMN_NAME = 'isDefault'
  ) AND EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'customer_groups'
      AND COLUMN_NAME = 'is_default'
  ) THEN 'UPDATE customer_groups SET is_default = `isDefault`'
  WHEN EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'customer_groups'
      AND COLUMN_NAME = 'isDefault'
  ) THEN 'ALTER TABLE customer_groups CHANGE COLUMN `isDefault` `is_default` TINYINT(1) NOT NULL DEFAULT 0'
  WHEN NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'customer_groups'
      AND COLUMN_NAME = 'is_default'
  ) THEN 'ALTER TABLE customer_groups ADD COLUMN is_default TINYINT(1) NOT NULL DEFAULT 0'
  ELSE 'SELECT 1'
END;
PREPARE club_group_column_stmt FROM @club_group_column_sql;
EXECUTE club_group_column_stmt;
DEALLOCATE PREPARE club_group_column_stmt;

-- اگر نسخهٔ قبلی هر دو ستون را داشت، داده کپی شده؛ ستون قدیمی را حذف می‌کنیم
-- تا اجرای دوبارهٔ migration نتواند مقدار جدید را با دادهٔ stale بازنویسی کند.
SET @club_group_legacy_drop_sql = IF(
  EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'customer_groups'
      AND COLUMN_NAME = 'isDefault'
  ) AND EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'customer_groups'
      AND COLUMN_NAME = 'is_default'
  ),
  'ALTER TABLE customer_groups DROP COLUMN `isDefault`',
  'SELECT 1'
);
PREPARE club_group_legacy_drop_stmt FROM @club_group_legacy_drop_sql;
EXECUTE club_group_legacy_drop_stmt;
DEALLOCATE PREPARE club_group_legacy_drop_stmt;

-- club_sms_campaigns.message_ids
SET @club_campaign_column_sql = CASE
  WHEN EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'club_sms_campaigns'
      AND COLUMN_NAME = 'messageIds'
  ) AND EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'club_sms_campaigns'
      AND COLUMN_NAME = 'message_ids'
  ) THEN 'UPDATE club_sms_campaigns SET message_ids = `messageIds` WHERE `messageIds` IS NOT NULL'
  WHEN EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'club_sms_campaigns'
      AND COLUMN_NAME = 'messageIds'
  ) THEN 'ALTER TABLE club_sms_campaigns CHANGE COLUMN `messageIds` `message_ids` JSON NULL'
  WHEN NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'club_sms_campaigns'
      AND COLUMN_NAME = 'message_ids'
  ) THEN 'ALTER TABLE club_sms_campaigns ADD COLUMN message_ids JSON NULL'
  ELSE 'SELECT 1'
END;
PREPARE club_campaign_column_stmt FROM @club_campaign_column_sql;
EXECUTE club_campaign_column_stmt;
DEALLOCATE PREPARE club_campaign_column_stmt;

SET @club_campaign_legacy_drop_sql = IF(
  EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'club_sms_campaigns'
      AND COLUMN_NAME = 'messageIds'
  ) AND EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'club_sms_campaigns'
      AND COLUMN_NAME = 'message_ids'
  ),
  'ALTER TABLE club_sms_campaigns DROP COLUMN `messageIds`',
  'SELECT 1'
);
PREPARE club_campaign_legacy_drop_stmt FROM @club_campaign_legacy_drop_sql;
EXECUTE club_campaign_legacy_drop_stmt;
DEALLOCATE PREPARE club_campaign_legacy_drop_stmt;
