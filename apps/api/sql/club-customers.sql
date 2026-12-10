-- مشتریان باشگاه مشتریان و گروه‌هایشان
-- ============================================================================
-- چرا این فایل وجود دارد
--
-- جدول `club_customers` و `customer_groups` در هیچ فایل `sql/`ی ساخته نمی‌شدند
-- و فقط با `synchronize` (که در production خاموش است) به وجود می‌آمدند.
-- اما `club_automatic_sms_logs` یک FOREIGN KEY به `club_customers` دارد، پس
-- فایل `club-automatic-sms.sql` هم شکست می‌خورد:
--
--   ERROR 1824 (HY000): Failed to open the referenced table 'club_customers'
--
-- ترتیب اجرا مهم است:
--   ۱) این فایل  (club_customers و customer_groups)
--   ۲) club-sms-campaigns.sql
--   ۳) club-automatic-sms.sql
--
-- ⚠️ توجه به ستون‌های قدیمی
-- نسخهٔ اول این جدول ستون‌های `firstName` و `lastName` داشت و بعداً با
-- `club-customers-full-name.sql` به یک ستون `fullName` تبدیل شد. این فایل
-- **از اول** شکل جدید را می‌سازد، پس اگر جدول تازه ساخته می‌شود، هرگز نباید
-- `club-customers-full-name.sql` را روی آن اجرا کنید (آن فایل برای مهاجرت
-- جدول‌های قدیمی است و `DROP COLUMN firstName` دارد).
--
-- idempotent است: اجرای دوباره هیچ خطایی نمی‌دهد.
--
-- اجرا:
--   mysql -u root -p monshim < apps/api/sql/club-customers.sql
-- ============================================================================

-- ۱) گروه‌های مشتریان — قبل از club_customers، چون FK به آن ارجاع می‌دهد.
CREATE TABLE IF NOT EXISTS customer_groups (
  id CHAR(36) NOT NULL,
  barber_id CHAR(36) NOT NULL,
  name VARCHAR(100) NOT NULL,
  -- گروه پیش‌فرض («همه») که سیستم خودش می‌سازد و کاربر حذفش نمی‌کند.
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
    ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  -- یک آرایشگر نمی‌تواند دو گروه با نام یکسان داشته باشد.
  UNIQUE KEY UQ_customer_groups_barber_name (barber_id, name),
  CONSTRAINT FK_customer_groups_barber FOREIGN KEY (barber_id)
    REFERENCES barber_profile (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- ۲) مشتریان باشگاه
CREATE TABLE IF NOT EXISTS club_customers (
  id CHAR(36) NOT NULL,
  barber_id CHAR(36) NOT NULL,
  -- شناسهٔ کاربر سایت (User.id) که مشتری است
  customer_id INT NOT NULL,
  group_id CHAR(36) NULL,
  -- نام کامل در لحظهٔ ثبت (اسنپ‌شات، تا تغییر نام کاربر سابقه را عوض نکند)
  fullName VARCHAR(160) NOT NULL,
  phone VARCHAR(11) NOT NULL,
  -- تاریخ تولد میلادی — مبنای «پیامک تولد». nullable چون اکثر آرایشگرها
  -- هنگام افزودن سریع مشتری تاریخ تولد را نمی‌دانند و باید بعداً اضافه شود.
  birth_date DATE NULL,
  created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
    ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (id),
  -- یک مشتری فقط یک بار در باشگاه هر آرایشگر ثبت می‌شود.
  UNIQUE KEY UQ_club_customers_barber_customer (barber_id, customer_id),
  KEY IDX_club_customers_barber_phone (barber_id, phone),
  KEY IDX_club_customers_group (group_id),
  CONSTRAINT FK_club_customers_barber FOREIGN KEY (barber_id)
    REFERENCES barber_profile (id) ON DELETE CASCADE,
  -- ⚠️ نام جدول `user` است، نه `users`: TypeORM از نام کلاس entity استفاده
  -- می‌کند (`@Entity() User` → جدول `user`) و هیچ naming strategy سراسری
  -- snake_case/جمع‌ساز در این پروژه وجود ندارد. اگر `users` بنویسیم، MySQL
  -- کل CREATE TABLE را با «ERROR 1824: Failed to open the referenced table
  -- 'users'» رد می‌کند و **هیچ‌کدام** از جدول‌های باشگاه ساخته نمی‌شوند
  -- (نتیجه: هر سه تب پیامک باشگاه ۵۰۳).
  CONSTRAINT FK_club_customers_customer FOREIGN KEY (customer_id)
    REFERENCES user (id) ON DELETE CASCADE,
  -- حذف گروه، مشتری را حذف نمی‌کند — فقط از گروه خارج می‌شود.
  CONSTRAINT FK_club_customers_group FOREIGN KEY (group_id)
    REFERENCES customer_groups (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;