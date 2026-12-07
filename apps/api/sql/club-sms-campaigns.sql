-- کمپین ارسال گروهی پیامک باشگاه مشتریان
-- ============================================================================
-- علت وجود این فایل — باگ واقعی reported در production:
--
--   GET /api/club/campaigns  →  503 Service Unavailable
--
-- جدول `club_sms_campaigns` هیچ‌گاه با فایل `sql/` ساخته نمی‌شد و فقط با
-- `synchronize` (که در development روشن و در **production خاموش** است) به وجود
-- می‌آمد. روی production سرویس با `ER_NO_SUCH_TABLE` مواجه می‌شد و
-- `AllExceptionsFilter` آن را به «زیرساخت پایگاه داده آماده نیست» (۵۰۳) تبدیل
-- می‌کرد.
--
-- اجرای دستی این فایل در production دیگر **الزامی** نیست:
-- `SmsCampaignSchemaService` هنگام بالا آمدن سرویس وجود جدول را بررسی و در
-- صورت نبود از روی متادیتای entity می‌سازد (`ENABLE_SCHEMA_MUTATIONS`).
-- این فایل برای زمانی است که می‌خواهید پیش از deploy، یا با کاربر دیتابیسی که
-- مجوز CREATE ندارد، دستی بسازید.
--
-- idempotent است: اجرای دوباره هیچ خطایی نمی‌دهد.
--
-- اجرا:
--   mysql -u root -p monshim < apps/api/sql/club-sms-campaigns.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS club_sms_campaigns (
  id CHAR(36) NOT NULL,
  barber_id CHAR(36) NOT NULL,
  message TEXT NOT NULL,
  -- pending → approved/rejected → sent/failed (نگاه کنید به SmsCampaignStatus)
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  -- اسنپ‌شات گیرنده‌ها در لحظهٔ ثبت: [{"fullName": "...", "phone": "09..."}]
  -- عمداً JSON است تا تغییر/حذف مشتری روی سابقهٔ ارسال اثر نگذارد.
  recipients JSON NOT NULL,
  recipient_count INT NOT NULL DEFAULT 0,
  sent_count INT NOT NULL DEFAULT 0,
  -- ادمینی که کمپین را بررسی کرد
  reviewed_by INT NULL,
  reviewed_at DATETIME NULL,
  review_note VARCHAR(500) NULL,
  sent_at DATETIME NULL,
  -- خروجی درگاه پیامک
  pack_id VARCHAR(64) NULL,
  message_ids JSON NULL,
  cost DECIMAL(12, 3) NULL,
  send_error VARCHAR(500) NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
    ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  -- فهرست «کمپین‌های من» همیشه با barber_id و مرتب‌شده بر createdAt خوانده
  -- می‌شود؛ این ایندکس همان کوئری را پوشش می‌دهد.
  KEY IDX_club_sms_campaigns_barber_created (barber_id, created_at),
  -- صف بررسی ادمین: فیلتر بر اساس وضعیت + جدیدترین‌ها
  KEY IDX_club_sms_campaigns_status_created (status, created_at),
  CONSTRAINT FK_club_sms_campaigns_barber FOREIGN KEY (barber_id)
    REFERENCES barber_profiles (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
