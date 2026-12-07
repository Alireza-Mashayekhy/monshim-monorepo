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
    REFERENCES barber_profiles (id) ON DELETE CASCADE,
  CONSTRAINT CHK_club_auto_sms_winback_day
    CHECK (winback_day_of_month >= 1 AND winback_day_of_month <= 28),
  CONSTRAINT CHK_club_auto_sms_winback_min_days
    CHECK (winback_min_days >= 0 AND winback_min_days <= 365)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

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
  -- جست‌وجوی cron: «ردیف‌های scheduled که تاریخشان رسیده»
  KEY IDX_club_auto_sms_due (status, scheduled_on),
  CONSTRAINT FK_club_auto_sms_log_barber FOREIGN KEY (barber_id)
    REFERENCES barber_profiles (id) ON DELETE CASCADE,
  CONSTRAINT FK_club_auto_sms_log_customer FOREIGN KEY (customer_id)
    REFERENCES club_customers (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
