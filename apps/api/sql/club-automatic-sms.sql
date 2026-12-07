-- پیامک‌های خودکار باشگاه مشتریان (تولد و ترمیم)
--
-- اجرای دستی این فایل در production دیگر **الزامی** نیست:
-- `ClubAutomaticSmsSchemaService` هنگام بالا آمدن بک‌اند وجود جدول‌ها را
-- بررسی و در صورت نبود از روی متادیتای entity می‌سازد. این فایل برای
-- زمانی است که می‌خواهید پیش از deploy یا با دسترسی CREATE محدود، دستی
-- بسازید.
--
-- ⚠️ چرا حیاتی است؟ نبود این جدول‌ها فقط یک ۵۰۰ در پنل نیست: cron
-- پیامک تولد/ترمیم هر ۱۰ دقیقه خطلاگ می‌دهد و هیچ پیامکی نمی‌رود،
-- یعنی قابلیت «خریداری‌شده» بی‌صدا مرده است و کاربر فکر می‌کند فعال است.

CREATE TABLE IF NOT EXISTS club_automatic_sms_settings (
  id CHAR(36) NOT NULL,
  barber_id CHAR(36) NOT NULL,
  birthday_enabled TINYINT(1) NOT NULL DEFAULT 0,
  birthday_message TEXT NULL,
  winback_enabled TINYINT(1) NOT NULL DEFAULT 0,
  winback_message TEXT NULL,
  -- حداکثر ۲۸ تا در همهٔ ماه‌ها معتبر باشد (۲۹/۳۰/۳۱ در ماه کوتاه هرگز
  -- اجرا نمی‌شود و یک «تنظیم خاموش نامرئی» می‌سازد).
  winback_day_of_month INT NOT NULL DEFAULT 1,
  winback_min_days INT NOT NULL DEFAULT 60,
  last_birthday_run_on VARCHAR(10) NULL,
  last_winback_run_on VARCHAR(10) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY UQ_club_auto_sms_settings_barber (barber_id),
  CONSTRAINT FK_club_auto_sms_settings_barber FOREIGN KEY (barber_id)
    REFERENCES barber_profile (id) ON DELETE CASCADE,
  CONSTRAINT CHK_club_auto_sms_winback_day
    CHECK (winback_day_of_month >= 1 AND winback_day_of_month <= 28),
  CONSTRAINT CHK_club_auto_sms_winback_min_days
    CHECK (winback_min_days >= 0 AND winback_min_days <= 365)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ----------------------------------------------------------------------------
-- ⚠️ درس گرفته‌شده از یک باگ واقعی در production:
--
-- نسخهٔ اول این فایل، FOREIGN KEYهایی *داخل* CREATE TABLE داشت. نتیجه:
--   • REFERENCES barber_profiles  → نام غلط (جدول واقعی barber_profile است)
--                                    → ERROR 1824: Failed to open the
--                                      referenced table 'barber_profiles'
--   • REFERENCES club_customers   → جدولش در هیچ sql/ی ساخته نمی‌شد
--                                    → همان ERROR 1824
--
-- و چون MySQL کل CREATE TABLE را رد می‌کند، **هیچ‌کدام** از این دو جدول
-- ساخته نمی‌شد و کل قابلیت پیامک خودکار مرده بود.
--
-- راه‌حل: جدول‌ها را بدون FK بساز، بعد FK را جدا و فقط اگر جدول والد واقعاً
-- هست اضافه کن. این‌طور یک پیش‌نیاز جاافتاده، ساخت بقیهٔ جدول‌ها را نمی‌شکند.
-- ----------------------------------------------------------------------------

-- ۱) جدول لاگ را بدون هیچ FOREIGN KEY بساز. `club_customers` و
--    `barber_profile` هر دو ممکن است هنوز نباشند و MySQL کل CREATE را با
--    «ERROR 1824: Failed to open the referenced table» رد می‌کند — آن‌وقت
--    جدول لاگ هم ساخته نمی‌شد و کل قابلیت پیامک خودکار می‌مرد.
CREATE TABLE IF NOT EXISTS club_automatic_sms_logs (
  id CHAR(36) NOT NULL,
  barber_id CHAR(36) NOT NULL,
  customer_id CHAR(36) NULL,
  kind VARCHAR(20) NOT NULL,
  -- scheduled = زمان‌بندی‌شده برای یک روز آینده (ترمیم دستی)
  status VARCHAR(20) NOT NULL DEFAULT 'sending',
  -- تنها برای ترمیم دستی: روز ارسال با تقویم میلادی (YYYY-MM-DD تهران)
  scheduled_on VARCHAR(10) NULL,
  -- ⚠️ کلید یکتای ضد ارسال تکراری: هستهٔ درستی «یک‌بار در سال/ماه برای
  -- هر مشتری». سرویس قبل از ارسال این ردیف را درج می‌کند؛ اگر درج با
  -- خطای یکتایی شکست بخورد، پیامک نمی‌رود. حتی با اجرای هم‌زمان چند
  -- نمونهٔ سرویس (cron) هم درست کار می‌کند.
  dedupe_key VARCHAR(190) NOT NULL,
  customer_name VARCHAR(160) NOT NULL,
  phone VARCHAR(11) NOT NULL,
  message TEXT NOT NULL,
  error_message VARCHAR(500) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  UNIQUE KEY IDX_club_auto_sms_dedupe (dedupe_key),
  KEY IDX_club_auto_sms_barber_kind (barber_id, kind, created_at),
  KEY IDX_club_auto_sms_log_customer (customer_id),
  -- جست‌وجوی cron: «ردیف‌های scheduled که تاریخشان رسیده»
  KEY IDX_club_auto_sms_due (status, scheduled_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ۲) FOREIGN KEYها را فقط وقتی اضافه کن که جدول والد واقعاً وجود دارد.
--    این کار با INFORMATION_SCHEMA انجام می‌شود، نه با فرض موفقیت CREATE بالا.
SET @has_barber_profile := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
);

SET @has_club_customers := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_customers'
);

SET @has_log_barber_fk := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_automatic_sms_logs'
    AND CONSTRAINT_NAME = 'FK_club_auto_sms_log_barber'
);

SET @has_log_customer_fk := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_automatic_sms_logs'
    AND CONSTRAINT_NAME = 'FK_club_auto_sms_log_customer'
);

SET @sql_log_barber_fk := IF(
  @has_barber_profile > 0 AND @has_log_barber_fk = 0,
  'ALTER TABLE club_automatic_sms_logs ADD CONSTRAINT FK_club_auto_sms_log_barber FOREIGN KEY (barber_id) REFERENCES barber_profile (id) ON DELETE CASCADE',
  'SELECT ''FK barber: از قبل هست یا barber_profile نیست — رد شد.'' AS وضعیت'
);

SET @sql_log_customer_fk := IF(
  @has_club_customers > 0 AND @has_log_customer_fk = 0,
  'ALTER TABLE club_automatic_sms_logs ADD CONSTRAINT FK_club_auto_sms_log_customer FOREIGN KEY (customer_id) REFERENCES club_customers (id) ON DELETE SET NULL',
  'SELECT ''FK customer: از قبل هست یا club_customers نیست — رد شد.'' AS وضعیت'
);

PREPARE stmt_log_barber_fk FROM @sql_log_barber_fk;
EXECUTE stmt_log_barber_fk;
DEALLOCATE PREPARE stmt_log_barber_fk;

PREPARE stmt_log_customer_fk FROM @sql_log_customer_fk;
EXECUTE stmt_log_customer_fk;
DEALLOCATE PREPARE stmt_log_customer_fk;

-- ۳) گزارش نهایی
SELECT
  'club_automatic_sms_logs' AS جدول,
  'OK' AS وضعیت,
  IF(@has_club_customers > 0, 'FK کامل', 'FK مشتری اضافه نشد — sql/club-customers.sql را اجرا و این فایل را دوباره بزنید') AS توضیح;
