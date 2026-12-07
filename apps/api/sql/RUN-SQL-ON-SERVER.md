# اجرای فایل‌های SQL روی سرور production

> مرجع سریع برای deploy. برای چک‌لیست کامل، `DEPLOY-CHECKLIST.md` را ببینید.

---

## ۰. اول: کدام فایل‌ها را باید اجرا کنی؟

### ترتیب اجرا (مهم — FKها وابستگی دارند)

```bash
# ۱) پایهٔ باشگاه: groups و customers  (FK به barber_profile و users)
# ۲) کمپین‌ها                          (FK به barber_profile)
# ۳) پیامک خودکار                      (FK به barber_profile و club_customers)
```

| #   | فایل                                  | چه می‌سازد                               | اجرای دوباره؟                           |
| --- | ------------------------------------- | ---------------------------------------- | --------------------------------------- |
| ۱   | `club-customers.sql`                  | `customer_groups` + `club_customers`     | ✅ امن                                  |
| ۲   | `club-sms-campaigns.sql`              | `club_sms_campaigns` — **رفع ۵۰۳**       | ✅ امن                                  |
| ۳   | `club-automatic-sms.sql`              | `club_automatic_sms_settings` + `_logs`  | ✅ امن                                  |
| ۴   | `public-page-discount-plan-scope.sql` | ستون `applicable_plan_ids`               | ✅ امن (check می‌کند)                   |
| —   | `club-customers-full-name.sql`        | مهاجرت `firstName/lastName` → `fullName` | ❌ **هرگز دو بار** — `DROP COLUMN` دارد |

> ⚠️ `club-customers-full-name.sql` **فقط** برای جدول‌هایی است که با نسخهٔ
> قدیمی (دو ستون `firstName`/`lastName`) ساخته شده‌اند. اگر `club_customers` را
> با `club-customers.sql` (فایل بالا) ساختی، هرگز آن را اجرا نکن.

### 🐞 دو باگی که روی سرور واقعی پیدا شد

**۱. `ERROR 1824: Failed to open the referenced table 'barber_profiles'`**

نام جدول والد در سه فایل `barber_profiles` (جمع) بود، در حالی که جدول واقعی
`barber_profile` (مفرد) است. چون MySQL کل `CREATE TABLE` را رد می‌کند،
جدول کمپین‌ها **هرگز** ساخته نمی‌شد. ✅ رفع شد.

**۲. `ERROR 1824: ... 'club_customers'`**

`club_automatic_sms_logs` یک FK به `club_customers` داشت، اما هیچ فایل `sql/`ی
آن جدول را نمی‌ساخت. ✅ حالا `club-customers.sql` هست و فایل پیامک خودکار
FK را **جدا از CREATE** و فقط وقتی جدول والد وجود دارد اضافه می‌کند.

**۳. `ERROR 1054: Unknown column 'applicable_to'`**

دیتابیس شما از نسخهٔ قدیمی‌تر restore شده و `applicable_to` را ندارد، در
حالی که `public-page-discounts.sql` (نسخهٔ فعلی repo) آن را از قبل دارد.
یعنی آن جدول در دیتابیس شما با repo هم‌خوان نیست. ✅ اسکریپت حالا اول
وجود جدول/ستون را چک می‌کند و به‌جای شکستن، پیام روشن می‌دهد.

**نکته:** اگر `ENABLE_SCHEMA_MUTATIONS` (پیش‌فرض `true`) روشن باشد، گاردهای بوت
(`SmsCampaignSchemaService` و `ClubAutomaticSmsSchemaService`) هر سه جدول باشگاه را
خودکار می‌سازند و اجرای دستی **لازم نیست**. اجرای دستی برای وقتی است که:

- می‌خواهی قبل از deploy مطمئن شوی، یا
- کاربر دیتابیس مجوز `CREATE` ندارد و گارد شکست می‌خورد.

---

## ۱. اگر با **Docker** بالا آمده (سه سرویس در `docker-compose.prod.yml`)

نمونهٔ این پروژه `monshim_mysql_prod` است. مسیر فایل SQL **بیرون** کانتینر است
(کد داخل ایمیج کپی می‌شود، پس `apps/api/sql` را داخل کانتینر پیدا نمی‌کنی).

```bash
# روی سرور، در ریشهٔ پروژه
cd /path/to/monshim

# ۱) نام دیتابیس و پسورد را از .env بخوان
grep -E '^(DATABASE_NAME|DATABASE_PASSWORD)=' infra/.env

# ۲) اجرای فایل — از stdin به mysql داخل کانتینر
docker exec -i monshim_mysql_prod \
  mysql -u root -p"$(grep '^DATABASE_PASSWORD=' infra/.env | cut -d= -f2-)" \
  "$(grep '^DATABASE_NAME=' infra/.env | cut -d= -f2-)" \
  < apps/api/sql/club-sms-campaigns.sql

# ۳) بدون آرگومان‌های دستی هم می‌شود (پسورد از داخل کانتینر لازم نیست):
docker exec -it monshim_mysql_prod \
  mysql -u root -p"$DATABASE_PASSWORD" "$DATABASE_NAME" \
  -e "SOURCE /dev/stdin" < apps/api/sql/club-sms-campaigns.sql
```

اگر `docker exec -i ... < فایل` را زدی و **هیچ خروجی ندیدی**، یعنی موفق بوده —
`mysql` در صورت خطا حتماً پیام می‌دهد.

### چک نهایی

```bash
docker exec -it monshim_mysql_prod mysql -u root -p"$DATABASE_PASSWORD" "$DATABASE_NAME" \
  -e "SHOW TABLES LIKE 'club_%'; SHOW TABLES LIKE 'customer_groups';"
```

باید `club_sms_campaigns` را ببینی.

---

## ۲. استقرار با **PM2** (نمونهٔ سرور شما: `monshim-api-production`)

> ⚠️ در مستندات قدیمی نام پروسه `monshim-backend` نوشته شده، اما روی این سرور
> **`monshim-api-production`** است. همیشه نام واقعی را از `pm2 list` بردار.

### ۲-۱. یافتن مسیر `.env` واقعی (مهم‌ترین قدم)

`apps/api/src/app.module.ts` → `ConfigModule.forRoot()` است و `envFilePath` ندارد،
یعنی Nest به‌صورت پیش‌فرض `.env` را از **`cwd` پروسه** می‌خواند — نه از کنار کد.
پس اول `cwd` را از خود PM2 بپرس:

```bash
pm2 jlist | python3 -c "
import json,sys
p=[x for x in json.load(sys.stdin) if x['name']=='monshim-api-production'][0]
e=p['pm2_env']
print('cwd   =', e.get('pm_cwd'))
print('script=', e.get('pm_exec_path'))
print('NODE_ENV =', e.get('NODE_ENV'))
"
```

دو حالت ممکن است:

| `cwd`                | فایل `.env`               | ریشهٔ پروژه |
| -------------------- | ------------------------- | ----------- |
| `<project>/apps/api` | `<project>/apps/api/.env` | `<project>` |
| `<project>` (ریشه)   | `<project>/.env` ⚠️       | `<project>` |

> ⚠️ اگر `cwd` ریشهٔ پروژه بود و `.env` آنجاست، **قبل از هر چیز** بخوانید بند
> ۲-۱-۲ در `DEPLOY-CHECKLIST.md` — این حالت می‌تواند باعث شود `NODE_ENV`
> خوانده نشود. برای اجرای SQL مهم نیست، ولی برای خود سرویس مهم است.

### ۲-۲. روش پیشنهادی: اسکریپت آماده

```bash
cd /path/to/monshim

# فقط بررسی — هیچ تغییری نمی‌دهد
./apps/api/sql/apply-sql.sh --check

# نمایش دستور بدون اجرا
./apps/api/sql/apply-sql.sh --dry-run club-sms-campaigns.sql

# اجرا
./apps/api/sql/apply-sql.sh club-sms-campaigns.sql
```

اسکریپت خودش:

1. `cwd` پروسه را از `pm2 jlist` می‌خواند و `.env` همان‌جا را پیدا می‌کند
2. `DATABASE_*` را از `.env` می‌خواند (بدون `source`، پس مقادیر دارای `#`/`@`/`"` نمی‌شکنند)
3. اگر `DATABASE_HOST` نام سرویس Docker بود (`mysql`) و resolve نشد، روی `127.0.0.1` می‌رود
4. اتصال و نسخهٔ MySQL را چک می‌کند
5. **بکاپ** در `/var/backups/monshim-<تاریخ>.sql.gz` می‌گیرد
6. فایل را اجرا می‌کند و وضعیت هر جدول را قبل/بعد نشان می‌دهد
7. پسورد را در `MYSQL_PWD` می‌گذارد (در `ps` و `history` دیده نمی‌شود)

اگر `pm2 jlist` در دسترس نبود یا نام پروسه فرق داشت:

```bash
./apps/api/sql/apply-sql.sh --app <نام-واقعی> club-sms-campaigns.sql
./apps/api/sql/apply-sql.sh --env /abs/path/.env club-sms-campaigns.sql
```

### ۲-۳. روش دستی (بدون اسکریپت)

```bash
cd /path/to/monshim/apps/api     # همان cwdی که PM2 با آن اجرا می‌کند

# مقادیر را ببین (ستون‌های خالی یعنی سرویس هم نمی‌تواند وصل شود)
grep -E '^DATABASE_' .env

mysql -h 127.0.0.1 -P 3306 -u root -p 'monshim' \
  < sql/club-sms-campaigns.sql
```

برای اینکه پسورد در `history` نماند:

```bash
printf '[client]\nuser=%s\npassword=%s\n' "$USERNAME" "$PASSWORD" > ~/.my.cnf
chmod 600 ~/.my.cnf
mysql monshim < sql/club-sms-campaigns.sql
```

### ۲-۴. چک نهایی

```bash
cd /path/to/monshim
./apps/api/sql/apply-sql.sh --check
```

باید `club_sms_campaigns` را `OK` ببینی.

## ۳. روش جایگزین: اجرای خودکار با گارد بوت (بدون دست زدن به دیتابیس)

اگر می‌خواهی خودت DDL نزنی، کافی است نسخهٔ جدید را deploy و سرویس را ری‌استارت کنی:

```bash
# ۱) بکاپ (همیشه، نه فقط این بار)
cd /path/to/monshim/apps/api
MYSQL_PWD="$(grep '^DATABASE_PASSWORD=' .env | cut -d= -f2-)" \
  mysqldump -h 127.0.0.1 -u "$(grep '^DATABASE_USERNAME=' .env | cut -d= -f2-)" \
  --single-transaction --routines --triggers \
  "$(grep '^DATABASE_NAME=' .env | cut -d= -f2-)" \
  | gzip > /var/backups/monshim-$(date +%F-%H%M).sql.gz

# ۲) deploy کن (کامیت dc45d39 یا جدیدتر) و ری‌استارت
pm2 restart monshim-api-production --update-env

# ۳) لاگ بوت را ببین — باید این خط را ببینی:
pm2 logs monshim-api-production --lines 200 --nostream | grep -i "کمپین پیامک"
```

خروجی موفق:

```
[Instance 0] [Nest] ... [SmsCampaignSchemaService] جدول «club_sms_campaigns» (کمپین پیامک باشگاه) ساخته شد.
```

گارد `SmsCampaignSchemaService` هنگام بوت جدول را `CREATE TABLE IF NOT EXISTS` می‌کند
و **هرگز مانع بوت نمی‌شود** — اگر مجوز `CREATE` نبود، فقط یک `ERROR` لاگ می‌کند و
سرویس بالا می‌آید (و کمپین‌ها همچنان ۵۰۳ می‌دهند).

> ⚠️ شرط: `ENABLE_SCHEMA_MUTATIONS` باید `false` **نباشد** (پیش‌فرض `true`).
> چک سریع: `pm2 env monshim-api-production | grep ENABLE_SCHEMA_MUTATIONS`
>
> و `NODE_ENV` باید `production` باشد، نه خالی (بند ۲-۱ را ببینید).

---

## ۴. تأیید نهایی — بدون هیچ DDL

روی میزبان PM2، ساده‌ترین راه همان اسکریپت است:

```bash
./apps/api/sql/apply-sql.sh --check
```

یا اگر می‌خواهی کل ۲۲ بررسی را ببینی:

```bash
cd /path/to/monshim/apps/api
MYSQL_PWD="$(grep '^DATABASE_PASSWORD=' .env | cut -d= -f2-)" \
  mysql -h 127.0.0.1 -u "$(grep '^DATABASE_USERNAME=' .env | cut -d= -f2-)" \
  "$(grep '^DATABASE_NAME=' .env | cut -d= -f2-)" \
  < sql/PRE-DEPLOY-CHECK.sql
```

**همه باید `OK` باشند.** اگر یکی `MISSING` بود، کمپین/دراور باشگاه می‌شکند.

در آخر، از بیرون تست کن:

```bash
curl -i -H "Authorization: Bearer <توکن آرایشگر>" \
  https://monshiim.ir/api/club/campaigns
```

باید `200` با بدنهٔ `{"data":[]}` یا فهرست کمپین‌ها باشد — نه `503`.

---

## ۵. اگر خطا گرفتی

| خطا                                 | معنی                   | کار                                                  |
| ----------------------------------- | ---------------------- | ---------------------------------------------------- |
| `ERROR 1045 Access denied`          | پسورد/کاربر غلط        | `DATABASE_USERNAME`/`PASSWORD` را از `.env` چک کن    |
| `ERROR 1049 Unknown database`       | نام دیتابیس غلط        | `DATABASE_NAME` را چک کن                             |
| `ERROR 1146 Table doesn't exist`    | جدول مادر نیست         | `club_customers`/`customer_groups` را هم بساز        |
| `ERROR 1215 Cannot add foreign key` | `barber_profiles` نبود | اول جدول پروفایل باید باشد؛ یا FK را از فایل حذف کن  |
| `ERROR 1064 Syntax error`           | نسخهٔ MySQL قدیمی      | `SELECT VERSION();` — فایل‌ها برای 8.0 نوشته شده‌اند |
| `Duplicate column name`             | فایل یک‌بار اجرا شده   | اشکالی ندارد، رد شو (فقط برای فایل‌های `ALTER`)      |
| خروجی خالی                          | موفق                   | ✅                                                   |

> ⚠️ **هرگز** `club-customers-full-name.sql` را دو بار اجرا نکن — `DROP COLUMN` دارد و
> بار دوم با خطا می‌ایستد.
