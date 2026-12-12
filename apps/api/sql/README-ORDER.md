# ترتیب اجرای فایل‌های SQL

> این سند **از روی کد نوشته شده**، نه از حافظه. هر ادعای آن با فایل یا تست
> قابل ردگیری است (ستون «مدرک»).
>
> آخرین بازبینی: پس از اصلاح `public-page-subscription.sql`.

---

## ۰. قاعدهٔ کلی: چه چیزی واقعاً باید اجرا شود؟

در production `synchronize` **خاموش** است، ولی سرویس هنگام بوت چند «گارد
اسکیما» دارد که جدول/ستون جامانده را **خودشان** می‌سازند. پس همهٔ فایل‌های
`sql/` را «الزامی» تصور نکنید و همه را هم اجرا نکنید.

| وضعیت         | معنی                                                                                                                               |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 🟢 **خودکار** | گارد بوت می‌سازدش. اجرای دستی اختیاری است (فقط برای وقتی که دسترسی `ALTER`/`CREATE` محدود است و می‌خواهید قبل از deploy انجام شود) |
| 🟠 **الزامی** | **هیچ گاردی ندارد**. اگر اجرا نشود، در زمان اجرا خطا می‌گیرید                                                                      |
| 🔴 **مرگبار** | اگر اجرا نشود، سرویس **اصلاً بالا نمی‌آید** (Nest بوت را متوقف می‌کند → 502)                                                       |

### گاردهای موجود (idempotent؛ بعضی نام‌های قدیمی را نیز با حفظ داده rename می‌کنند)

| گارد                         | چه چیزی را تضمین می‌کند                                                                                                                                                                                                                                                   | مدرک                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| **`GlobalSchemaGuard`**      | **همهٔ entity های برنامه**: جدولِ ناموجود را می‌سازد و ستونِ جامانده را اضافه می‌کند، با ترتیب FOREIGN KEY و در **دو فاز** (اول اسکلِت جدول‌ها، بعد ستون‌ها). مالک یگانهٔ DDL جدول‌های باشگاه است و نام‌های قدیمی `isDefault`/`messageIds` را هم با حفظ داده اصلاح می‌کند | `common/schema/global-schema-guard.service.ts` |
| `BarberService.onModuleInit` | ستون‌های `barber_profile`: `is_publicly_visible` 🔴، `pending_changes`، `pending_status`، `pending_rejection_reason`، `updated_at`، و شش ستون تماس/موقعیت (`contact_phone`, `instagram`, `whatsapp`, `telegram`, `latitude`, `longitude`)                                 | `barber.service.ts:194-306`                    |
| `BookingSchemaService`       | جدول `bookings` + `slot_holds`                                                                                                                                                                                                                                            | `booking-schema.service.ts:GUARDED_ENTITIES`   |
| `PublicPageSchemaService`    | `public_page_discounts`, `discount_usages`                                                                                                                                                                                                                                | `public-page-schema.service.ts`                |
| `SubscriptionSchemaService`  | `sms_usages`, `subscription_plans`                                                                                                                                                                                                                                        | `subscription-schema.service.ts:49`            |
| `BlogSchemaService`          | `blog_articles` (فقط **ساخت**؛ ستون اضافه نمی‌کند)                                                                                                                                                                                                                        | `blog-schema.service.ts`                       |

> ⚠️ نام‌های camelCase قدیمی فقط برای دو ستون باشگاه مشخصاً map شده‌اند.
> برای هر نام قدیمی دیگر باید مهاجرت SQL صریح اضافه شود؛ گارد به‌تنهایی
> ستون‌های ناشناخته را rename نمی‌کند.
>
> ⚠️ `GlobalSchemaGuard` این‌ها را **پوشش نمی‌دهد** و همچنان دستی لازم است:
> **دادهٔ seed** (استان/شهر، پلن‌ها، تنظیمات پیش‌فرض) و **کلید یکتا/ایندکسی که
> روی entity تعریف نشده** (مثل `uq_user_national_code` و `uq_barber_profile_slug`
> — گارد ستونشان را می‌سازد ولی `UNIQUE KEY` را نه).

---

## ۱. قبل از هر چیز: بکاپ

```bash
mysqldump --single-transaction --routines --triggers \
  -u root -p <db> > /var/backups/monshim-$(date +%F-%H%M).sql
tail -3 /var/backups/monshim-*.sql | tail -3      # باید «Dump completed» باشد
```

بکاپی که restore آن تست نشده، بکاپ نیست — یک‌بار روی دیتابیس قرنطینه restore
کنید. جزئیات در `docs/DEPLOY.md` بخش ۱.

---

## ۲. بررسی وضعیت فعلی (فقط SELECT، هیچ تغییری نمی‌دهد)

```bash
mysql -u root -p <db> < apps/api/sql/PRE-DEPLOY-CHECK.sql
```

ردیف‌هایی با وضعیت `OK`، `MISSING` یا `LEGACY` برمی‌گرداند.

- **هیچ `MISSING` یا `LEGACY` نبود** → بپرید به بخش ۴.
- **`MISSING` یا `LEGACY` داشت** → جدول «ستون ← فایل مسئول» در بخش ۳ را
  ببینید و فقط همان فایل‌ها را روی همین دیتابیس اجرا کنید.

---

## ۳. ترتیب اجرا — به ترتیب وابستگی، نه حروف الفبا

ترتیب زیر از روی وابستگی‌های واقعی (FOREIGN KEY و ارجاع به جدول دیگر)
استخراج شده است. عدد = گام اجرا.

### گام ۱ — جدول‌های پایه (اگر تازه نصب می‌کنید)

🟠 الزامی. این هفت جدول در **هیچ** فایل `sql/`ای ساخته نمی‌شوند؛ فرض بر این
است که از نصب اولیه وجود دارند. اگر دیتابیس خالی است، اول باید با
`synchronize` (در محیط غیر-production) ساخته شوند، وگرنه همهٔ `ALTER`ها با
`Table doesn't exist` شکست می‌خورند.

```
user, bookings, barber_profile, subscription_plans,
user_subscriptions, cities, provinces
```

### گام ۲ — آرایشگر (`barber_profile`)

| فایل                            | نیاز                                      | اگر نباشد چه می‌شود                                                                                                            |
| ------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `barber-visibility.sql`         | 🔴 **مرگبار**                             | سرویس بالا نمی‌آید (502)                                                                                                       |
| `barber-contact-location.sql`   | 🟢 خودکار                                 | با گارد ساخته می‌شود                                                                                                           |
| `barber-profile-updated-at.sql` | 🟢 خودکار                                 | با گارد ساخته می‌شود (بخش `updated_at`)                                                                                        |
| `slot-interval-minutes.sql`     | 🟢 خودکار                                 | با `GlobalSchemaGuard` ساخته می‌شود (`slot_interval_minutes`) — **قبلاً 🟠 بود** و همین ستون باعث ۵۰۳ روی همهٔ `/club/*` می‌شد |
| `public-page.sql` ← بخش `slug`  | 🟢 خودکار (ستون) / 🟠 دستی (`UNIQUE KEY`) | ستون `slug` را گارد سراسری می‌سازد؛ کلید یکتای `uq_barber_profile_slug` را نه                                                  |

> چرا `barber-visibility` اول؟ چون تنها فایلی است که **کل سایت** را زمین
> می‌زند. اگر هیچ فایل دیگری را اجرا نکنید، این یکی را اجرا کنید.

### گام ۳ — رزرو (`bookings`)

⚠️ هر سه فایل روی **یک جدول** `ALTER` می‌زنند. ترتیب بین‌شان مهم نیست
(ستون‌هایشان جدا هستند) ولی همه باید قبل از deploy اجرا شوند.

| فایل                                     | نیاز                                                | ستون‌ها                                                                                                            |
| ---------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `booking-cancellation-refunds.sql`       | 🟠 الزامی                                           | `canceled_by`, `canceled_at`                                                                                       |
| `deposit-link-and-slot-holds.sql`        | 🟠 الزامی (ستون‌ها) / 🟢 خودکار (جدول `slot_holds`) | `deposit_requested_at`, `holds_slot` + جدول `slot_holds`                                                           |
| `booking-manual-columns.sql`             | 🟢 خودکار                                           | `send_deposit_link`, `send_sms_reminder`, `reminder_hours`, `reminder_sent_at`, `deposit_token`, `deposit_paid_at` |
| `public-page.sql` ← بخش `online_paid_at` | 🟠 الزامی                                           | `online_paid_at`                                                                                                   |

### گام ۴ — اشتراک و پرداخت

| فایل                              | نیاز                                      | نکته                                                                                                                  |
| --------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `user-national-code.sql`          | 🟢 خودکار (ستون) / 🟠 دستی (`UNIQUE KEY`) | ستون `national_code` را گارد سراسری می‌سازد؛ کلید یکتای `uq_user_national_code` را نه                                 |
| `user-subscription-reserved.sql`  | 🟢 خودکار (guarded)                       | مقدار `reserved` را به ENUM اضافه می‌کند؛ اگر مقدار غیرمنتظره‌ای در ENUM باشد **عمداً fail می‌شود** تا داده خراب نشود |
| `public-page-subscription.sql`    | 🟠 الزامی                                 | `plan_type` + `free_trial_sms_sent_at` + چهار پلن. ⚠️ **همین فایل تازه اصلاح شد** — بخش ۵ را بخوانید                  |
| `public-page-expiry-reminder.sql` | 🟠 الزامی                                 | `expiry_reminder_sms_sent_at`                                                                                         |
| `sms-usage-ledger.sql`            | 🟢 خودکار                                 | جدول `sms_usages`                                                                                                     |

### گام ۵ — کد تخفیف و صفحهٔ اختصاصی

| فایل                                           | نیاز                                                         | نکته                                                                                                                                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `public-page.sql`                              | 🟢 خودکار (جدول/ستون‌ها) / 🟠 دستی (`UNIQUE KEY` روی `slug`) | `slug`، `online_paid_at`، جدول `barber_public_page_purchases` همه را `GlobalSchemaGuard` می‌سازد؛ فقط کلید یکتای `slug` را نه                                                                           |
| `public-page-discounts.sql`                    | 🟠 الزامی                                                    | کامل است (شامل `applicable_plan_ids` و `starts_at`)                                                                                                                                                     |
| `public-page-discount-starts-at-migration.sql` | 🟢 خودکار (guarded)                                          | فقط برای دیتابیس‌های قدیمی؛ اگر جدول تازه با فایل بالا ساخته شده، **لازم نیست**                                                                                                                         |
| `public-page-discount-plan-scope.sql`          | 🟢 خودکار (guarded)                                          | مهاجرت جدول قدیمی: اگر جدول از قبل هست ولی `applicable_plan_ids` ندارد، ستون را با همان تعریف entity (`JSON NULL`) اضافه می‌کند. idempotent — روی نصب تازه `SELECT 1` می‌زند                            |
| `public-page-discounts-legacy-columns.sql`     | 🟢 خودکار (guarded)                                          | بقیهٔ ستون‌های entity روی جدول قدیمی: `applicable_to`، `max_total_uses`، `max_uses_per_user`، `used_count`، `expires_at`، `purpose`، `payment_id`، `discount_amount`. فقط افزودنی، بدون `DROP`/`UPDATE` |

### گام ۶ — باشگاه مشتریان (ترتیب **اجباری** است)

```
club-customers.sql          ← اول: club_customers و customer_groups
club-sms-campaigns.sql      ← دوم: FK به barber_profile
club-automatic-sms.sql      ← سوم: FK به club_customers
club-schema-hardening.sql   ← چهارم: ترمیم/rename ستون‌های قدیمی با حفظ داده
```

> چرا این ترتیب؟ `club-automatic-sms.sql` برای `club_customers` کلید خارجی
> می‌سازد. اگر `club_customers` هنوز ساخته نشده باشد:
> `ERROR 1824: Failed to open the referenced table 'club_customers'`.
> ترتیب سه فایل اول در `apply-migrations.steps.js` enforce می‌شود؛ فایل
> `club-schema-hardening.sql` پس از ساخت جدول‌ها ستون‌های قدیمی را ترمیم می‌کند.
> در حالت معمول، `GlobalSchemaGuard` همین بررسی را هنگام بوت انجام می‌دهد.

| فایل                            | نیاز                                                                                  |
| ------------------------------- | ------------------------------------------------------------------------------------- |
| `club-customers-birth-date.sql` | 🟢 خودکار (گارد باشگاه)                                                               |
| `club-customers-full-name.sql`  | **فقط برای مهاجرت جدول قدیمی**. روی نصب تازه **اجرا نکنید** (`DROP COLUMN firstName`) |

### گام ۷ — بقیه

| فایل       | نیاز                      |
| ---------- | ------------------------- |
| `blog.sql` | 🟢 خودکار (فقط ساخت جدول) |

---

## ۴. بعد از اجرا

```bash
# ۱) دوباره چک
mysql -u root -p <db> < apps/api/sql/PRE-DEPLOY-CHECK.sql   # باید همه OK باشند

# ۲) تازه‌سازی build
pnpm install --frozen-lockfile
pnpm --filter @monshim/api build

# ۳) restart و تأیید
pm2 restart monshim-backend
curl -sf http://127.0.0.1:3000/api/health/ready && echo "ready"
```

---

## ۵. 🔴 باگی که در همین بازبینی پیدا و رفع شد

فایل `sql/public-page-subscription.sql` چهار پلن «پروفایل اختصاصی» را با
نام ستون‌های **snake_case** درج می‌کرد:

```sql
(id, plan_key, name, sms_count, price, duration_days, description,
 is_active, sort_order, plan_type, ...)
```

اما در این پروژه **NamingStrategy وجود ندارد** و entity `SubscriptionPlan`
برای این سه ستون `name:` نداده است. یعنی ستون‌ها در دیتابیس واقعاً
`durationDays` / `isActive` / `sortOrder` هستند. نتیجهٔ اجرا:

```
ERROR 1054 (42S22): Unknown column 'duration_days' in 'field list'
```

یعنی **هیچ‌کدام** از آن چهار پلن ساخته نمی‌شد و خرید/تمدید «پروفایل
اختصاصی» در production کار نمی‌کرد.

**چرا هیچ تستی این را نگرفته بود:** `SubscriptionSchemaService` فقط
**ستون** اضافه می‌کند (`ensureEntitySchema` هیچ‌وقت `INSERT` اجرا نمی‌کند)، پس
گارد سبز بود در حالی که خود فایل SQL اصلاً اجرا نمی‌شد.

**اکنون:** نام ستون‌ها camelCase شد و سه تست در
`src/public-page/discount-api.e2e.spec.ts` قفلش می‌کنند (فهرست ستون‌های
`INSERT`، نام‌های camelCase، و `ON DUPLICATE KEY UPDATE`). تست به‌صورت منفی هم
بررسی شد: با برگرداندن نسخهٔ باگ‌دار، هر سه قرمز می‌شوند.

> اگر قبلاً این فایل را روی production اجرا کرده‌اید و با `ERROR 1054`
> تمام شده: چون `INSERT` تنها DML فایل است و در یک statement بود، **هیچ
> نیم‌کاره‌ای باقی نمانده** — فقط نسخهٔ اصلاح‌شده را دوباره اجرا کنید.
> دو `ALTER` بالای فایل ممکن است قبلاً اعمال شده باشند؛ بخش ۲ را بزنید تا
> ببینید `MISSING` هست یا نه، و اگر نیستید از `--force` استفاده نکنید.

---

## ۶. فایل‌هایی که **دوباره اجرا نمی‌شوند** (one-shot)

**۱۶ فایل از ۲۳ فایل**، دستور `ALTER TABLE` بدون گارد وجودی دارند و اجرای
دوباره‌شان `Duplicate column name` (یا برای `MODIFY`/`DROP`، خطای دیگر) می‌دهد.
اگر مطمئن نیستید، **اول بپرسید**:

```bash
mysql -u root -p <db> -e "SHOW COLUMNS FROM barber_profile LIKE 'slot_interval_minutes';"
```

### اجرای شرطی امن (MySQL)

```sql
SET @sql := (
  SELECT IF(
    EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
           WHERE TABLE_SCHEMA = DATABASE()
             AND TABLE_NAME = 'barber_profile'
             AND COLUMN_NAME = 'slot_interval_minutes'),
    'SELECT ''already there''',
    'ALTER TABLE barber_profile ADD COLUMN slot_interval_minutes INT NOT NULL DEFAULT 30'
  )
);
PREPARE s FROM @sql; EXECUTE s; DEALLOCATE PREPARE s;
```

> با `mysql < file.sql` اگر یکی از دستورات fail شود، بقیه **ادامه پیدا
> می‌کنند** و mysql کد خطا برمی‌گرداند. پس حتماً exit code را چک کنید یا
> `set -e` و اجرای تکی داشته باشید.

---

## ۷. کدام فایل‌ها را می‌شود بی‌خطر دوباره زد؟

این دسته‌بندی با **تجزیهٔ AST هر فایل** (sqlglot) استخراج شده، نه با grep.

### ✅ بی‌خطر (یا فقط‌خواندنی) — ۱۲ فایل

| فایل                                           | دلیل                                                                                          |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `PRE-DEPLOY-CHECK.sql`                         | فقط `SELECT` — هیچ DDL/DML در AST نیست                                                        |
| `blog.sql`                                     | فقط `CREATE TABLE IF NOT EXISTS`                                                              |
| `club-customers.sql`                           | فقط `CREATE TABLE IF NOT EXISTS`                                                              |
| `club-sms-campaigns.sql`                       | فقط `CREATE TABLE IF NOT EXISTS`                                                              |
| `public-page-discounts.sql`                    | فقط `CREATE TABLE IF NOT EXISTS` (روی جدول موجود هیچ ستونی اضافه نمی‌کند)                     |
| `sms-usage-ledger.sql`                         | فقط `CREATE TABLE IF NOT EXISTS`                                                              |
| `public-page-discount-starts-at-migration.sql` | `ALTER` داخل `PREPARE` که رشته‌اش با `EXISTS(...)` انتخاب می‌شود                              |
| `public-page-discount-plan-scope.sql`          | همان الگو: `ALTER ... ADD COLUMN applicable_plan_ids JSON NULL` اگر ستون نباشد (idempotent)   |
| `public-page-discounts-legacy-columns.sql`     | ۸ × (جدول هست؟ ستون هست؟) → `SELECT 1` یا `ADD COLUMN` با همان تعریف entity (idempotent)      |
| `club-automatic-sms.sql`                       | `CREATE TABLE IF NOT EXISTS` + دو `ADD CONSTRAINT FK` داخل گارد وجودی                         |
| `club-schema-hardening.sql`                    | guarded `CHANGE`/`ADD`/`UPDATE`/`DROP` برای ستون‌های نام‌گذاری قدیمی؛ تکرار آن idempotent است |
| `user-subscription-reserved.sql`               | `MODIFY` داخل `PREPARE` با بررسی `INFORMATION_SCHEMA` (روی ENUM غیرمنتظره عمداً fail می‌شود)  |

> جمع: ۱ فقط‌خواندنی + ۵ فقط‌CREATE + ۶ مهاجرت گارددار = **۱۲ فایل**
>
> دو نکته دربارهٔ ردیف‌های گارددار:
>
> - `club-automatic-sms.sql` — `CREATE TABLE IF NOT EXISTS` است، ولی دو
>   `ALTER ... ADD CONSTRAINT FOREIGN KEY` دارد که **داخل گارد** هستند
>   (`@has_log_barber_fk = 0`). اجرای دوباره بی‌خطر است.
> - `user-subscription-reserved.sql` — گارد دارد و اجرای دوباره‌اش بی‌خطر
>   است، **جز** وقتی ENUM مقدار غیرمنتظره‌ای داشته باشد؛ آن‌جا عمداً با
>   `SELECT * FROM __unexpected_subscription_status_enum__` fail می‌شود تا
>   داده‌ای بی‌صدا خراب نشود. این باگ نیست، محافظ است.

### ⛔️ فقط یک‌بار — ۱۴ فایل

`barber-contact-location.sql`، `barber-profile-updated-at.sql`،
`barber-visibility.sql`، `booking-cancellation-refunds.sql`،
`booking-manual-columns.sql`، `club-customers-birth-date.sql`،
`club-customers-full-name.sql`،
`deposit-link-and-slot-holds.sql`،
`public-page-expiry-reminder.sql`، `public-page-subscription.sql`،
`public-page.sql`، `slot-interval-minutes.sql`، `user-national-code.sql`

> ⚠️ دو مورد از این گروه خطرناک‌ترند، چون فقط `Duplicate column` نمی‌دهند:
>
> - `club-customers-full-name.sql` → `DROP COLUMN firstName, lastName`.
>   روی جدولی که از اول با شکل جدید ساخته شده کاری برای انجام ندارد ولی
>   خطا می‌دهد. روی جدول قدیمی دقیقاً همان کاری است که باید بکند.
> - `user-national-code.sql` → `ADD UNIQUE KEY`. اگر رکوردهای موجود
>   `national_code` تکراری داشته باشند با `ERROR 1062` شکست می‌خورد و
>   **باید** دستی بررسی شود، نه با `--force` رد شود.

---

## ۸. حداقلِ مطلق (اگر وقت کم است)

اگر فقط می‌خواهید سرویس بالا بیاید و بیلد جدید سالم باشد، سه چیز:

```bash
# ۱) این یکی مرگبار است — بدونش 502
mysql -u root -p <db> < apps/api/sql/barber-visibility.sql

# ۲) چک کنید چه چیز دیگری کم است
mysql -u root -p <db> < apps/api/sql/PRE-DEPLOY-CHECK.sql
```

و بعد هر `MISSING` را با جدول بخش ۳ رفع کنید. بقیه را گارد بوت می‌سازد.

> 🚨 استثنا: اگر `ENABLE_SCHEMA_MUTATIONS` را در `.env` روی `false` گذاشته
> باشید، **همهٔ** فایل‌های 🟢 خودکار هم الزامی می‌شوند. مقدار پیش‌فرض
> `true` است (`runtime-flags.ts`).

---

## ۹. نتیجهٔ آخرین بازبینی خودکار (چطور این سند تأیید شد)

این سند با اجرای واقعی ابزار بازبینی نوشته/اصلاح شد، نه با چشم:

| بررسی                                 | روش                                                                                        | نتیجه          |
| ------------------------------------- | ------------------------------------------------------------------------------------------ | -------------- |
| نام ستون‌ها در SQL = نام واقعی entity | استخراج اسکیمای TypeORM از ۲۹ جدول + تجزیهٔ AST هر ۲۳ فایل با sqlglot و تطبیق ستون‌به‌ستون | ۰ ناسازگاری    |
| `CREATE TABLE` هر ۱۱ جدول کامل است    | همان‌ها در برابر متادیتای entity                                                           | ✅             |
| `PRE-DEPLOY-CHECK` فقط‌خواندنی است    | پیمایش AST: هیچ گره `Insert/Update/Delete/Alter/Drop/Create` وجود ندارد                    | ✅             |
| ۵۰ شاخهٔ آن سالم است                  | هر شاخه ۲ ستون، خواندنی، `INFORMATION_SCHEMA`، برچسب یکتا                                  | ✅             |
| ترتیب اجرا معتبر است                  | گراف وابستگی (۳ یال) + بررسی اینکه سند ترتیب توپولوژیک می‌دهد                              | ✅             |
| دسته‌بندی «بی‌خطر/یک‌بار» درست است    | شمارش ساختاری `ALTER` داخل/بیرون گارد                                                      | ۸ / ۱۵         |
| `INSERT` چهار پلن واقعاً اجرا می‌شود  | ترجمهٔ MySQL→SQLite با sqlglot و اجرای واقعی روی اسکیمای entity                            | ۴ پلن ساخته شد |

### سه ایرادی که همین بازبینی پیدا کرد

1. **`barber_profile.slug`** در `PRE-DEPLOY-CHECK` نبود — تنها ستونِ
   بی‌گاردِ پروفایل. اضافه شد.
2. **`user_subscriptions.status ← reserved`** هم چک نمی‌شد — نبودش خرید
   اشتراک را با `ERROR 1265` می‌شکند. اضافه شد. (۴۸ → ۵۰ ردیف)
3. **دسته‌بندی one-shot در نسخهٔ اول این سند غلط بود**: `club-automatic-sms.sql`
   و `user-subscription-reserved.sql` را «یک‌بار» شمرده بودم، در حالی که هر
   دو گارد دارند. اصلاح شد.

---

## ۱۰. اجرای خودکار — اسکریپت

اجرای دستی ۲۳ فایل با ترتیب درست خطاپذیر است. اسکریپت آماده است:

```bash
cd apps/api

# ۱) ببین چه چیزی اجرا می‌شود و مقصد درست است (هیچ تغییری نمی‌دهد)
node scripts/apply-migrations.js --dry-run --expect-database monshim

# ۲) ببین چه چیزی قبلاً اجرا شده (بدون اجرا)
node scripts/apply-migrations.js --status --expect-database monshim

# ۳) بکاپ بگیر (جدول ۱ این سند)

# ۴) اجرا؛ در پایان PRE-DEPLOY-CHECK باید clean باشد
DATABASE_NAME=monshim node scripts/apply-migrations.js --expect-database monshim
```

### چه می‌کند

| مرحله         | رفتار                                                                       |
| ------------- | --------------------------------------------------------------------------- |
| جدول‌های پایه | اگر یکی نباشد، **هیچ فایلی** اجرا نمی‌شود و پیام می‌دهد کدام کم است         |
| ترتیب         | همان ترتیب بخش ۳ (از `scripts/apply-migrations.steps.js` — تنها منبع حقیقت) |
| اجرای دوباره  | دستور‌به‌دستور؛ `Duplicate column`/`Table exists` بی‌خطر رد می‌شود          |
| خطای واقعی    | فوراً متوقف می‌شود، نام فایل و کد خطا را می‌گوید، exit code = ۱             |
| پایان         | `PRE-DEPLOY-CHECK` را اجرا و نتیجه را تفکیک می‌کند                          |
| پیش‌نیاز نبود | فایل رد می‌شود با دلیلش — نه خطا                                            |

### چرا «دستور‌به‌دستور» و نه کل فایل

این تفاوت مهم است و یک باگ واقعی بود. `booking-manual-columns.sql` شش دستور
`ALTER` دارد. اگر کل فایل یک‌جا به MySQL فرستاده شود و یکی از ستون‌ها از قبل
باشد، MySQL روی **اولین** `Duplicate column` بقیهٔ فایل را رها می‌کند — سه
ستون هرگز ساخته نمی‌شوند و گزارش «موفق» می‌شود. اسکریپت هر دستور را جدا
می‌فرستد، پس بقیه ادامه می‌یابند.

### منبع حقیقت: `INFORMATION_SCHEMA`، نه متن `CREATE TABLE`

`CREATE TABLE IF NOT EXISTS` روی جدولی که از قبل وجود دارد **هیچ ستونی اضافه
نمی‌کند**. پس «اجرای موفق» یک فایل CREATE هیچ اثباتی بر کامل‌بودن اسکیما نیست.

اجراکنندهٔ قبلی بعد از هر فایل، ستون‌های متن `CREATE TABLE` را در یک cache
می‌ریخت و تصمیم `skipIfColumn` را از آن می‌گرفت. نتیجه در production (تخفیف‌ها):

```
QueryFailedError: Unknown column 'PublicPageDiscount.applicable_plan_ids'
→ HTTP 503 روی GET /api/admin/public-page/discounts
```

چون `public-page-discounts.sql` (که فقط CREATE دارد) روی جدول موجود هیچ
تغییری نمی‌داد، ولی cache فکر می‌کرد ستون ساخته شده و
`public-page-discount-plan-scope.sql` — تنها مسیر ساخت ستون — رد می‌شد.

رفتار فعلی:

| مرحله                                         | رفتار                                                                                                    |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| خواندن وضعیت                                  | ابتدای اجرا و **بعد از هر فایل** از `INFORMATION_SCHEMA` خوانده می‌شود (`createSchemaProbe().refresh()`) |
| تصمیم skip                                    | فقط از وضعیت واقعی دیتابیس؛ متن `CREATE TABLE` هرگز «واقعیت» فرض نمی‌شود                                 |
| تأیید بعد از اجرا                             | همهٔ ستون‌های اعلام‌شده یک‌بار دیگر روی دیتابیس سنجیده می‌شوند                                           |
| ستون لازمِ PRE-DEPLOY-CHECK که نیست           | شکاف واقعی → خط در گزارش + **exit code = ۱**                                                             |
| ستونی که فقط در CREATE است و گارد بوت می‌سازد | یادداشت (نه خطا)                                                                                         |

تست رگرسیون این حالت در `src/scripts/migration-runner.spec.ts` است: جدول قدیمی

- `CREATE TABLE IF NOT EXISTS` + نبود `applicable_plan_ids` → گام مهاجرت
  **نباید** skip شود.

### تفکیک نتیجهٔ PRE-DEPLOY-CHECK

`PRE-DEPLOY-CHECK` سه نوع ردیف دارد و همهٔ `MISSING`‌ها مشکل نیستند:

| نوع                       | مثال                              | `MISSING` یعنی                                                             |
| ------------------------- | --------------------------------- | -------------------------------------------------------------------------- |
| کلید یکتا / دادهٔ seed    | `user.national_code` (unique key) | 🟠 گارد فقط **ستون** می‌سازد، `UNIQUE KEY`/داده را نه — دستی لازم است      |
| ستونی که گارد بوت می‌سازد | `barber_profile.pending_changes`  | ✅ طبیعی — سرویس در بوت می‌سازدش                                           |
| ستون **قدیمی** camelCase  | `customer_groups.isDefault`       | ❌ وضعیت `LEGACY` یعنی هنوز وجود دارد و باید repair شود؛ `OK` یعنی حذف شده |

اسکریپت ستون‌های الزامیِ گاردشده را «طبیعی» می‌شمارد، اما `LEGACY`،
هر `MISSING` واقعی و نتیجهٔ خالی/نامعتبر را مشکل می‌گیرد و با exit code غیرصفر
تمام می‌شود.

### گزینه‌ها

| گزینه                      | کار                                                           |
| -------------------------- | ------------------------------------------------------------- |
| `--dry-run`                | هیچ تغییری اعمال نمی‌شود؛ فقط می‌گوید چه چیزی اجرا می‌شد      |
| `--status`                 | بدون اجرا می‌گوید کدام فایل‌ها اعمال شده‌اند                  |
| `--from <file>`            | از یک فایل مشخص شروع می‌کند (مثلاً بعد از خطای شبکه)          |
| `--force`                  | با وجود خطا ادامه می‌دهد — **خطرناک**                         |
| `--expect-database <name>` | اگر `DATABASE_NAME` متفاوت باشد، پیش از هر تغییر متوقف می‌شود |

### پیکربندی

همان `.env` سرویس (`apps/api/.env`):

```
DATABASE_HOST=...
DATABASE_PORT=3306
DATABASE_USERNAME=...
DATABASE_PASSWORD=...
DATABASE_NAME=...
```

### آنچه اسکریپت **نمی‌کند**

- بکاپ نمی‌گیرد. **قبلش بکاپ بگیرید.**
- جدول‌های پایه را نمی‌سازد (از نصب اولیه می‌آیند).
- `DROP`/`RENAME` خارج از فایل‌های `sql/` نمی‌زند. ولی خودِ
  `club-customers-full-name.sql` در پایان `DROP COLUMN firstName` دارد —
  برای همین فقط وقتی اجرا می‌شود که `firstName` واقعاً وجود داشته باشد.

### تست‌ها

منطق اسکریپت در `scripts/migration-lib.js` جدا شده و ۳۰ تست دارد
(`src/scripts/migration-lib.spec.ts`) که از **فایل‌های واقعی `sql/`** می‌خوانند.
از جمله:

- باگ «اجرای کل فایل» را قفل می‌کند (سه ستون، وسطی تکراری، سومی باید اجرا شود)
- `DROP COLUMN` داخل کامنت را با `DROP COLUMN` واقعی اشتباه نمی‌گیرد
- هر فایل موجود در `sql/` در فهرست ترتیب هست و برعکس (اگر فایل جدیدی اضافه
  شود و در `apply-migrations.steps.js` نیاید، تست قرمز می‌شود)
