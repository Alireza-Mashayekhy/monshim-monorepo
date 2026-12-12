-- ============================================================================
-- بررسی پیش از deploy — فقط SELECT است، هیچ چیزی را تغییر نمی‌دهد
-- ============================================================================
-- هدف: قبل از اینکه سرویس جدید بالا بیاید، ببینیم چه چیزی کم است.
--
-- چطور تفسیر کنید:
--   * `GlobalSchemaGuard` در بوت همهٔ entityهای ثبت‌شده را بررسی می‌کند؛
--     بعضی migrationها و کلیدهای یکتا همچنان باید با فایل‌های sql/ اعمال شوند.
--   * اگر `ENABLE_SCHEMA_MUTATIONS=false` باشد یا دیتابیس دسترسی
--     `CREATE`/`ALTER` نداشته باشد، گارد شکاف‌ها را log می‌کند و APIهای مربوط
--     ممکن است ۵۰۳ بدهند. (استثنا: ستون حیاتی `barber_profile.is_publicly_visible`
--     پیش از بوت توسط `BarberService` بررسی می‌شود.)
--   * این check را حتماً روی **همان دیتابیسی** اجرا کنید که API به آن وصل
--     است؛ اجرای migration روی دیتابیس restore/test، دیتابیس production را
--     تغییر نمی‌دهد.
--
-- اجرا:
--   mysql -u root -p monshim < apps/api/sql/PRE-DEPLOY-CHECK.sql
--
-- خروجی: هر ردیف وضعیت `OK`, `MISSING` یا (برای ستون قدیمی) `LEGACY` دارد.
-- ============================================================================

SELECT 'public_page_discounts.starts_at (اجرای migration پیش از deploy)' AS requirement,
       IF(COUNT(*) > 0, 'OK', 'MISSING') AS status
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
  AND COLUMN_NAME = 'starts_at'

-- ستون‌هایی که نبودشان *همهٔ* ای‌پی‌آی‌های کد تخفیف را ۵۰۳ می‌کند
UNION ALL
SELECT 'public_page_discounts.applicable_to (کاربرد کد تخفیف)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
  AND COLUMN_NAME = 'applicable_to'

UNION ALL
SELECT 'public_page_discounts.applicable_plan_ids (محدودکردن کد به پلن)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
  AND COLUMN_NAME = 'applicable_plan_ids'

-- بقیهٔ ستون‌های entity روی جدولِ ازقبل‌موجود: `CREATE TABLE IF NOT EXISTS`
-- آن‌ها را نمی‌سازد و نبودشان همان ۵۰۳ است (این بار روی `expires_at`).
-- رفع: `sql/public-page-discounts-legacy-columns.sql`
UNION ALL
SELECT 'public_page_discounts.expires_at (انقضای کد تخفیف)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
  AND COLUMN_NAME = 'expires_at'

UNION ALL
SELECT 'public_page_discounts.max_total_uses (سقف کل استفاده)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
  AND COLUMN_NAME = 'max_total_uses'

UNION ALL
SELECT 'public_page_discounts.max_uses_per_user (سقف استفادهٔ هر کاربر)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
  AND COLUMN_NAME = 'max_uses_per_user'

UNION ALL
SELECT 'public_page_discounts.used_count (شمارندهٔ مصرف)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'public_page_discounts'
  AND COLUMN_NAME = 'used_count'

UNION ALL
SELECT 'discount_usages.purpose (کاربرد مصرف)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'
  AND COLUMN_NAME = 'purpose'

UNION ALL
SELECT 'discount_usages.payment_id (کلید idempotency مصرف)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'
  AND COLUMN_NAME = 'payment_id'

-- ⚠️ ریشهٔ دیگر ۵۰۳ کد تخفیف: هر سه مسیر (لیست کدها در پنل، انتخاب پلن،
-- و quote) به `subscription_plans.plan_type` نیاز دارند. این ستون فقط با
-- `sql/public-page-subscription.sql` اضافه می‌شود و گارد بوت هم تازه اضافه
-- شده؛ چک دستی زودتر و صریح‌تر خبر می‌دهد.
UNION ALL
SELECT 'subscription_plans.plan_type (الزامی برای کد تخفیف)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription_plans'
  AND COLUMN_NAME = 'plan_type'

UNION ALL
SELECT 'user_subscriptions.status reserved (اجرای migration پیش از deploy)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_subscriptions'
  AND COLUMN_NAME = 'status' AND COLUMN_TYPE LIKE '%''reserved''%'

UNION ALL
SELECT 'barber_profile.is_publicly_visible (الزامی — نبودش سرویس را بالا نمی‌آورد)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'is_publicly_visible'

UNION ALL
SELECT 'barber_profile.pending_changes',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'pending_changes'

UNION ALL
SELECT 'barber_profile.pending_status',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'pending_status'

UNION ALL
SELECT 'barber_profile.pending_rejection_reason',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'pending_rejection_reason'

UNION ALL
SELECT 'barber_profile.contact_phone (راه‌های ارتباطی/مسیریابی)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'contact_phone'

UNION ALL
SELECT 'barber_profile.instagram (راه‌های ارتباطی/مسیریابی)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'instagram'

UNION ALL
SELECT 'barber_profile.whatsapp (راه‌های ارتباطی/مسیریابی)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'whatsapp'

UNION ALL
SELECT 'barber_profile.telegram (راه‌های ارتباطی/مسیریابی)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'telegram'

UNION ALL
SELECT 'barber_profile.latitude (موقعیت مکانی برای گوگل‌مپ/اسنپ)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'latitude'

UNION ALL
SELECT 'barber_profile.longitude (موقعیت مکانی برای گوگل‌مپ/اسنپ)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'longitude'

UNION ALL
SELECT 'site_settings.commission_mode',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'site_settings'
  AND COLUMN_NAME = 'commission_mode'

UNION ALL
SELECT 'site_settings.commission_tiers',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'site_settings'
  AND COLUMN_NAME = 'commission_tiers'

UNION ALL
SELECT 'site_settings.commission_max_amount',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'site_settings'
  AND COLUMN_NAME = 'commission_max_amount'

UNION ALL
SELECT 'blog_articles (table)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'blog_articles'

UNION ALL
SELECT 'user.national_code',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user'
  AND COLUMN_NAME = 'national_code'

UNION ALL
SELECT 'barber_profile.slot_interval_minutes',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'slot_interval_minutes'

UNION ALL
SELECT 'discount_usages.discount_amount (مبلغ تخفیف مصرف)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'discount_usages'
  AND COLUMN_NAME = 'discount_amount'

UNION ALL
SELECT 'bookings.deposit_token (لینک بیعانه)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
  AND COLUMN_NAME = 'deposit_token'

UNION ALL
SELECT 'barber_profile (table)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'

UNION ALL
SELECT 'site_settings (table)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'site_settings'

UNION ALL
SELECT 'subscription_plans.plan_type (پروفایل اختصاصی)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'subscription_plans'
  AND COLUMN_NAME = 'plan_type'

UNION ALL
SELECT 'user_subscriptions.free_trial_sms_sent_at (idempotency پیامک دورهٔ رایگان)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_subscriptions'
  AND COLUMN_NAME = 'free_trial_sms_sent_at'

UNION ALL
SELECT 'user_subscriptions.expiry_reminder_sms_sent_at (idempotency پیامک ۷ روز مانده)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_subscriptions'
  AND COLUMN_NAME = 'expiry_reminder_sms_sent_at'

UNION ALL
SELECT 'sms_usages (table — دفتر مصرف پیامک؛ نبودش کسر سهمیهٔ پیامکِ ثبت رزرو دستی را می‌شکند)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sms_usages'

UNION ALL
SELECT 'bookings.send_deposit_link (ثبت رزرو دستی — لینک بیعانه)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
  AND COLUMN_NAME = 'send_deposit_link'

UNION ALL
SELECT 'bookings.send_sms_reminder (ثبت رزرو دستی — پیامک یادآوری)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
  AND COLUMN_NAME = 'send_sms_reminder'

UNION ALL
SELECT 'bookings.reminder_hours (ثبت رزرو دستی — ساعت یادآوری)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
  AND COLUMN_NAME = 'reminder_hours'

UNION ALL
SELECT 'bookings.reminder_sent_at (جلوگیری از یادآوری تکراری)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
  AND COLUMN_NAME = 'reminder_sent_at'

UNION ALL
SELECT 'bookings.deposit_paid_at (پرداخت بیعانه از طریق لینک)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'bookings'
  AND COLUMN_NAME = 'deposit_paid_at'

UNION ALL
SELECT 'slot_holds (table — نگه‌داشتن موقت ساعت هنگام پرداخت آنلاین)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'slot_holds'

-- ----------------------------------------------------------------------------
-- جدول‌های باشگاه مشتریان: در production که TypeORM synchronize خاموش است،
-- فقط `GlobalSchemaGuard` یا فایل‌های club-*.sql آن‌ها را می‌سازند.
-- اگر MISSING دیدید، migration را روی همین دیتابیس اجرا کنید و لاگ بوت
-- GlobalSchemaGuard را برای خطای مجوز/flag بررسی کنید.
-- ----------------------------------------------------------------------------
UNION ALL
SELECT 'club_sms_campaigns (table — کمپین پیامک گروهی؛ نبودش ۵۰۳ می‌دهد)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_sms_campaigns'

UNION ALL
SELECT 'club_customers (table — مشتریان باشگاه)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_customers'

UNION ALL
SELECT 'customer_groups (table — گروه‌های مشتریان باشگاه)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_groups'

UNION ALL
SELECT 'club_automatic_sms_settings (table — پیامک خودکار باشگاه)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_automatic_sms_settings'

UNION ALL
SELECT 'club_automatic_sms_logs (table — لاگ پیامک تولد/ترمیم)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_automatic_sms_logs'

-- ----------------------------------------------------------------------------
-- ستون‌های حیاتی باشگاه مشتریان
--
-- دو دستهٔ جدا دارند و هر دو کل دراور «مرکز پیامک باشگاه» را از کار می‌انداختند:
--  ۱. ستون‌هایی که نام entity با نام SQL فرق داشت `isDefault` در برابر
--     `is_default` و `messageIds` در برابر `message_ids`. نتیجه ER_BAD_FIELD_ERROR
--     و ۵۰۳ (زیرساخت پایگاه داده آماده نیست) روی هر سه تب.
--  ۲. ستون `birth_date` که اصلاً وجود نداشت؛ بدونش تب «تولد» همیشه خالی است.
--
-- اگر MISMATCH دیدید: با ENABLE_SCHEMA_MUTATIONS=true گارد سراسری ستون‌های
-- جامانده/legacy-only را repair می‌کند؛ در صورت وجود هم‌زمان نام قدیمی و جدید،
-- `sql/club-schema-hardening.sql` را اجرا کنید. برای birth_date هم
-- `sql/club-customers-birth-date.sql` در ترتیب migration لحاظ شده است.
-- ----------------------------------------------------------------------------
UNION ALL
SELECT 'customer_groups.is_default (ستون — نه isDefault؛ نام اشتباه = ۵۰۳)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_groups'
  AND COLUMN_NAME = 'is_default'

UNION ALL
SELECT 'customer_groups.isDefault (ستون قدیمی camelCase — باید rename شود به is_default)',
       IF(COUNT(*) = 0, 'OK', 'LEGACY')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'customer_groups'
  AND COLUMN_NAME = 'isDefault'

UNION ALL
SELECT 'club_sms_campaigns.message_ids (ستون — نه messageIds؛ نام اشتباه = ۵۰۳)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_sms_campaigns'
  AND COLUMN_NAME = 'message_ids'

UNION ALL
SELECT 'club_sms_campaigns.messageIds (ستون قدیمی camelCase — باید rename شود به message_ids)',
       IF(COUNT(*) = 0, 'OK', 'LEGACY')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_sms_campaigns'
  AND COLUMN_NAME = 'messageIds'

UNION ALL
SELECT 'club_customers.birth_date (ستون — تاریخ تولد؛ بدونش تب «تولد» خالی است)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_customers'
  AND COLUMN_NAME = 'birth_date'

UNION ALL
SELECT 'club_customers.fullName (ستون — نام کامل، نام entity با SQL یکی است)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'club_customers'
  AND COLUMN_NAME = 'fullName'

UNION ALL
SELECT 'user (table — جدول کاربران؛ SQLهای قبلی اشتباهاً users می‌نوشتند)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user'

-- `barber_profile.slug` را `GlobalSchemaGuard` در بوت می‌سازد (قبلاً هیچ
-- گاردی نداشت و **همین** باعث `ER_BAD_FIELD_ERROR` روی `getBarberProfile()`
-- و در نتیجه ۵۰۳ روی همهٔ `/club/*` می‌شد). ستون `slot_interval_minutes`
-- هم همین‌طور — هر دو را `sql/public-page.sql` و
-- `sql/slot-interval-minutes.sql` هم می‌سازند، ولی لازم نیست دستی اجرا شوند.
-- نکته: گارد فقط **ستون** می‌سازد؛ `UNIQUE KEY` روی `slug`
-- (`uq_barber_profile_slug`) را نه.
UNION ALL
SELECT 'barber_profile.slug (آدرس صفحهٔ عمومی — تنها ستونِ بی‌گاردِ پروفایل)',
       IF(COUNT(*) > 0, 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'barber_profile'
  AND COLUMN_NAME = 'slug'

-- `status` باید مقدار `reserved` را داشته باشد. نبودش خرید اشتراک را می‌شکند
-- (`ERROR 1265: Data truncated for column 'status'`). فایل
-- `sql/user-subscription-reserved.sql` این را درست می‌کند.
UNION ALL
SELECT 'user_subscriptions.status ← reserved (خرید اشتراک)',
       IF(COLUMN_TYPE LIKE '%''reserved''%', 'OK', 'MISSING')
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_subscriptions'
  AND COLUMN_NAME = 'status';
