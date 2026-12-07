# اجرای فایل‌های SQL روی سرور production

> مرجع سریع برای deploy. برای چک‌لیست کامل، `DEPLOY-CHECKLIST.md` را ببینید.

---

## ۰. اول: کدام فایل‌ها را باید اجرا کنی؟

**فقط این‌ها اجباری‌اند** (بقیه قبلاً یک‌بار اجرا شده‌اند یا گارد بوت خودش می‌سازد):

| فایل | چه می‌کند | اجرای دوباره؟ |
|---|---|---|
| `sql/club-sms-campaigns.sql` | جدول `club_sms_campaigns` — **رفع ۵۰۳ کمپین‌ها** | ✅ امن (`IF NOT EXISTS`) |
| `sql/club-automatic-sms.sql` | جدول‌های پیامک تولد/ترمیم | ✅ امن (`IF NOT EXISTS`) |
| `sql/public-page-discount-plan-scope.sql` | ستون `applicable_plan_ids` | ❌ یک‌بار — بار دوم `Duplicate column` |
| `sql/club-customers-full-name.sql` | مهاجرت `firstName/lastName` → `fullName` | ❌ **هرگز دو بار** — `DROP COLUMN` دارد |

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

## ۲. اگر با **PM2** بالا آمده (بدون Docker)

دیتابیس روی خود سرور است (`DATABASE_HOST=127.0.0.1`).

```bash
cd /path/to/monshim/apps/api

# مقادیر را از .env بک‌اند بخوان (توجه: .env در apps/api است، نه ریشه)
grep -E '^DATABASE_' .env

mysql -h "${DATABASE_HOST:-127.0.0.1}" \
      -P "${DATABASE_PORT:-3306}" \
      -u "$DATABASE_USERNAME" \
      -p"$DATABASE_PASSWORD" \
      "$DATABASE_NAME" \
      < sql/club-sms-campaigns.sql
```

> 💡 بهتر است `~/.my.cnf` بسازی تا پسورد در `history` و `ps` نیفتد:
> ```bash
> printf '[client]\nuser=%s\npassword=%s\n' "$DATABASE_USERNAME" "$DATABASE_PASSWORD" > ~/.my.cnf
> chmod 600 ~/.my.cnf
> mysql "$DATABASE_NAME" < sql/club-sms-campaigns.sql
> ```

---

## ۳. روش بی‌خطر: راه ۲ (اجرای خودکار با گارد بوت)

اگر می‌خواهی دست به دیتابیس نزنی:

```bash
# ۱) بکاپ بگیر (همیشه، نه فقط این بار)
docker exec monshim_mysql_prod \
  mysqldump -u root -p"$DATABASE_PASSWORD" --single-transaction --routines --triggers \
  "$DATABASE_NAME" | gzip > /var/backups/monshim-$(date +%F-%H%M).sql.gz

# ۲) deploy کن (کامیت dc45d39 یا جدیدتر)
# ۳) لاگ بوت را ببین — باید این خط را ببینی:
docker logs monshim_backend_prod 2>&1 | grep -i "club_sms_campaigns\|کمپین پیامک"
```

گارد `SmsCampaignSchemaService` هنگام بوت جدول را `CREATE TABLE IF NOT EXISTS` می‌کند
و **هرگز مانع بوت نمی‌شود** — اگر مجوز `CREATE` نبود، فقط یک `ERROR` لاگ می‌کند و
سرویس بالا می‌آید (و کمپین‌ها همچنان ۵۰۳ می‌دهند).

---

## ۴. تأیید نهایی — بدون هیچ DDL

```bash
docker exec -i monshim_mysql_prod mysql -u root -p"$DATABASE_PASSWORD" "$DATABASE_NAME" \
  < apps/api/sql/PRE-DEPLOY-CHECK.sql
```

یا نسخهٔ تک‌خطی:

```bash
docker exec -it monshim_mysql_prod mysql -u root -p"$DATABASE_PASSWORD" "$DATABASE_NAME" -e "
SELECT 'club_sms_campaigns' AS t, IF(COUNT(*)>0,'OK','MISSING') AS st FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='club_sms_campaigns'
UNION ALL SELECT 'club_customers', IF(COUNT(*)>0,'OK','MISSING') FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='club_customers'
UNION ALL SELECT 'customer_groups', IF(COUNT(*)>0,'OK','MISSING') FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='customer_groups';"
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

| خطا | معنی | کار |
|---|---|---|
| `ERROR 1045 Access denied` | پسورد/کاربر غلط | `DATABASE_USERNAME`/`PASSWORD` را از `.env` چک کن |
| `ERROR 1049 Unknown database` | نام دیتابیس غلط | `DATABASE_NAME` را چک کن |
| `ERROR 1146 Table doesn't exist` | جدول مادر نیست | `club_customers`/`customer_groups` را هم بساز |
| `ERROR 1215 Cannot add foreign key` | `barber_profiles` نبود | اول جدول پروفایل باید باشد؛ یا FK را از فایل حذف کن |
| `ERROR 1064 Syntax error` | نسخهٔ MySQL قدیمی | `SELECT VERSION();` — فایل‌ها برای 8.0 نوشته شده‌اند |
| `Duplicate column name` | فایل یک‌بار اجرا شده | اشکالی ندارد، رد شو (فقط برای فایل‌های `ALTER`) |
| خروجی خالی | موفق | ✅ |

> ⚠️ **هرگز** `club-customers-full-name.sql` را دو بار اجرا نکن — `DROP COLUMN` دارد و
> بار دوم با خطا می‌ایستد.
