#!/usr/bin/env bash
# ============================================================================
# اجرای فایل‌های SQL روی دیتابیس production — برای استقرار PM2
# ============================================================================
#
# چرا این اسکریپت؟
#   نام کاربری/پسورد/نام دیتابیس را از **همان .envی که پروسهٔ PM2 می‌خواند**
#   می‌گیرد (نه از حدس و گمان)، فایل را اجرا می‌کند و نتیجه را تأیید می‌کند.
#   پسورد در `ps` و `history` دیده نمی‌شود (از MYSQL_PWD استفاده می‌کند).
#
# استفاده:
#   ./apps/api/sql/apply-sql.sh club-sms-campaigns.sql
#   ./apps/api/sql/apply-sql.sh --app monshim-api-production club-sms-campaigns.sql
#   ./apps/api/sql/apply-sql.sh --check          # فقط بررسی اتصال و اسکیما
#   ./apps/api/sql/apply-sql.sh --dry-run club-sms-campaigns.sql
#
# پیش‌نیاز: کلاینت `mysql` روی سرور نصب باشد:
#   Ubuntu/Debian:  sudo apt install -y default-mysql-client
#   Alma/Rocky:     sudo dnf install -y mysql
# ============================================================================
set -euo pipefail

APP_NAME="${PM2_APP_NAME:-monshim-api-production}"
ENV_FILE=""
DRY_RUN=0
CHECK_ONLY=0
SQL_FILE=""
PROJECT_ROOT=""

usage() {
  sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

die() {
  printf '\n❌ %s\n' "$*" >&2
  exit 1
}

ok() { printf '✅ %s\n' "$*"; }
step() { printf '\n▶ %s\n' "$*"; }

# ---------------------------------------------------------------- آرگومان‌ها
while [[ $# -gt 0 ]]; do
  case "$1" in
    --app) APP_NAME="$2"; shift 2 ;;
    --env) ENV_FILE="$2"; shift 2 ;;
    --project-root) PROJECT_ROOT="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --check) CHECK_ONLY=1; shift ;;
    -h|--help) usage ;;
    -*) die "آرگومان ناشناخته: $1" ;;
    *) SQL_FILE="$1"; shift ;;
  esac
done

# ------------------------------------------------- پیدا کردن ریشهٔ پروژه و .env
# PM2 هر پروسه را با cwd مشخصی اجرا می‌کند و ConfigModule پیش‌فرض `.env` را از
# همان cwd می‌خواند. پس دقیقاً همان مسیر را هدف می‌گیریم.
if [[ -z "$ENV_FILE" ]]; then
  if command -v pm2 >/dev/null 2>&1; then
    step "خواندن cwd پروسهٔ «$APP_NAME» از PM2"
    PM2_CWD="$(pm2 jlist 2>/dev/null | node -e '
      let raw = "";
      process.stdin.on("data", c => (raw += c));
      process.stdin.on("end", () => {
        try {
          const name = process.argv[1];
          const hit = JSON.parse(raw).find(p => p.name === name);
          if (!hit) { console.error(""); process.exit(0); }
          const env = hit.pm2_env || {};
          console.log(env.pm_cwd || env.pm_exec_path || "");
        } catch { console.error(""); }
      });
    ' "$APP_NAME" 2>/dev/null || true)"
  else
    PM2_CWD=""
  fi

  if [[ -n "${PM2_CWD:-}" && -d "$PM2_CWD" ]]; then
    ok "cwd پروسه: $PM2_CWD"
    # cwd معمولاً apps/api است؛ اگر .env همان‌جا نبود، به بالا می‌رویم.
    if [[ -f "$PM2_CWD/.env" ]]; then
      ENV_FILE="$PM2_CWD/.env"
      PROJECT_ROOT="$(cd "$PM2_CWD/../.." 2>/dev/null && pwd || echo "$PM2_CWD")"
    elif [[ -f "$PM2_CWD/apps/api/.env" ]]; then
      ENV_FILE="$PM2_CWD/apps/api/.env"
      PROJECT_ROOT="$PM2_CWD"
    fi
  else
    printf '⚠️  پروسهٔ «%s» در PM2 پیدا نشد (یا pm2 نصب نیست).\n' "$APP_NAME" >&2
    printf '   با --app <نام> یا PM2_APP_NAME=<نام> نام درست را بده،\n' >&2
    printf '   یا با --env <مسیر .env> مستقیم مشخص کن.\n' >&2
  fi
fi

if [[ -z "$ENV_FILE" || ! -f "$ENV_FILE" ]]; then
  die "فایل .env پیدا نشد. مسیرش را با --env بده، مثلاً:
     $0 --env /var/www/monshim/apps/api/.env club-sms-campaigns.sql"
fi
ok "فایل env: $ENV_FILE"

# --------------------------------------- خواندن امن DATABASE_* از .env
# عمداً `source` نمی‌کنیم: مقادیر .env می‌توانند کاراکترهایی داشته باشند که در
# bash تفسیر می‌شوند. فقط کلیدهای DATABASE_* را با پارس خط‌به‌خط می‌خوانیم.
read_env() {
  local key="$1" line value
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$ENV_FILE" | tail -n 1 || true)"
  [[ -z "$line" ]] && return 0
  value="${line#*=}"
  # حذف فاصلهٔ ابتدا/انتها
  value="$(printf '%s' "$value" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  # حذف کوتیشن‌های جفت
  if [[ "$value" == \"*\" && "$value" == *\" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "$value"
}

DB_HOST="$(read_env DATABASE_HOST)";     DB_HOST="${DB_HOST:-127.0.0.1}"
DB_PORT="$(read_env DATABASE_PORT)";     DB_PORT="${DB_PORT:-3306}"
DB_USER="$(read_env DATABASE_USERNAME)"; DB_USER="${DB_USER:-root}"
DB_PASS="$(read_env DATABASE_PASSWORD)"
DB_NAME="$(read_env DATABASE_NAME)"

[[ -z "${DB_NAME:-}" ]] && die "DATABASE_NAME در $ENV_FILE خالی است."
[[ -z "${DB_USER:-}" ]] && die "DATABASE_USERNAME در $ENV_FILE خالی است."

# آدرس‌هایی مثل `mysql` یا `db` نام سرویس Docker در شبکهٔ داخلی‌اند و از خود
# سرور قابل resolve نیستند؛ در آن حالت روی 127.0.0.1 امتحان می‌کنیم.
if [[ "$DB_HOST" != /* && "$DB_HOST" != "127.0.0.1" && "$DB_HOST" != "localhost" ]]; then
  if ! getent hosts "$DB_HOST" >/dev/null 2>&1; then
    printf '⚠️  میزبان «%s» از این سرور resolve نمی‌شود (نام سرویس داخل Docker است؟)\n' "$DB_HOST" >&2
    printf '   روی 127.0.0.1 تلاش می‌کنم...\n' >&2
    DB_HOST="127.0.0.1"
  fi
fi

printf '   دیتابیس: %s@%s:%s/%s\n' "$DB_USER" "$DB_HOST" "$DB_PORT" "$DB_NAME"

# ---------------------------------------------------------------- پیش‌نیازها
command -v mysql >/dev/null 2>&1 || die "کلاینت «mysql» روی این سرور نصب نیست.
     sudo apt install -y default-mysql-client     # Ubuntu/Debian
     sudo dnf install -y mysql                    # Alma/Rocky"

export MYSQL_PWD="$DB_PASS"   # پسورد در ps و history دیده نمی‌شود
MYSQL_ARGS=(-h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER" --protocol=TCP "$DB_NAME")

cleanup() { unset MYSQL_PWD; }
trap cleanup EXIT

# ------------------------------------------------------------ بررسی اتصال
step "بررسی اتصال به دیتابیس"
if ! mysql "${MYSQL_ARGS[@]}" -N -e "SELECT 1;" >/dev/null 2>&1; then
  die "اتصال ناموفق بود.
     • پسورد/کاربر را در $ENV_FILE چک کن
     • اگر MySQL در Docker است: docker ps | grep mysql  و پورت را با .env تطبیق بده
     • اگر خطای 1045 می‌گیری: DATABASE_PASSWORD
     • اگر خطای 2003 می‌گیری: سرویس MySQL بالا نیست یا پورت عوض شده"
fi
ok "اتصال برقرار است — $(mysql "${MYSQL_ARGS[@]}" -N -e 'SELECT VERSION();' 2>/dev/null)"

# --------------------------------------------------- گزارش وضعیت جدول‌ها
schema_report() {
  # یک کوئری، شش جدول. `GROUP BY` حذف شد چون `t.name` از قبل یکتاست.
  mysql "${MYSQL_ARGS[@]}" -t -e "
    SELECT t.name AS 'جدول', IF(x.TABLE_NAME IS NULL, 'MISSING', 'OK') AS 'وضعیت'
      FROM (SELECT 'club_sms_campaigns' AS name
            UNION ALL SELECT 'club_automatic_sms_settings'
            UNION ALL SELECT 'club_automatic_sms_logs'
            UNION ALL SELECT 'club_customers'
            UNION ALL SELECT 'customer_groups') AS t
      LEFT JOIN INFORMATION_SCHEMA.TABLES x
        ON x.TABLE_SCHEMA = DATABASE() AND x.TABLE_NAME = t.name;" \
    || printf '   (گزارش وضعیت خوانده نشد — مشکلی در اجرا نیست، فقط نمایش.)\n' >&2
}

step "وضعیت کنونی جدول‌های باشگاه"
schema_report

# --------------------------------------------------------------------------
# شناساگر «انحراف اسکیما» (schema drift)
#
# باگ واقعی: دیتابیس production از نسخهٔ قدیمی‌تر restore شده بود و
# `public_page_discounts.applicable_to` را نداشت، در حالی که repo آن را
# از قبل دارد. مهاجرت با «ERROR 1054: Unknown column» شکست.
#
# این بخش ستون‌های کلیدی‌ای که کد به آن‌ها تکیه می‌کند را چک می‌کند و
# کمبود را *قبل* از اجرای مهاجرت نشان می‌دهد.
# --------------------------------------------------------------------------
step "شناساگر انحراف اسکیما (ستون‌های کلیدی)"
mysql "${MYSQL_ARGS[@]}" -t -e "
  SELECT c.tbl AS 'جدول', c.col AS 'ستون', IF(x.COLUMN_NAME IS NULL,'MISSING','OK') AS 'وضعیت'
  FROM (SELECT 'public_page_discounts' AS tbl, 'applicable_to' AS col
        UNION ALL SELECT 'public_page_discounts', 'starts_at'
        UNION ALL SELECT 'public_page_discounts', 'applicable_plan_ids'
        UNION ALL SELECT 'barber_profile', 'is_publicly_visible'
        UNION ALL SELECT 'barber_profile', 'pending_changes') AS c
  LEFT JOIN INFORMATION_SCHEMA.COLUMNS x
    ON x.TABLE_SCHEMA = DATABASE()
   AND x.TABLE_NAME = c.tbl AND x.COLUMN_NAME = c.col;" 2>/dev/null \
  || printf '   (گزارش انحراف خوانده نشد — نمایشی است، اجرا را متوقف نمی‌کند.)\n' >&2

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  exit 0
fi

# ------------------------------------------------------------ اجرای فایل
# بدون آرگومان، مجموعهٔ کامل و به‌ترتیب اجرا می‌شود (FKها وابسته‌اند).
if [[ -z "$SQL_FILE" ]]; then
  step ""all" — اجرای مجموعهٔ باشگاه به ترتیب وابستگی"
  SQL_FILES=(
    "club-customers.sql"          # customer_groups + club_customers
    "club-sms-campaigns.sql"      # club_sms_campaigns  (رفع ۵۰۳)
    "club-automatic-sms.sql"      # settings + logs
    "public-page-discount-plan-scope.sql"
  )
else
  SQL_FILES=("$SQL_FILE")
fi

ok "فایل‌های SQL: ${SQL_FILES[*]}"

if [[ "$DRY_RUN" -eq 1 ]]; then
  step "dry-run — دستورهایی که اجرا می‌شد"
  for f in "${SQL_FILES[@]}"; do
    printf '   mysql -h %s -P %s -u %s … "%s" < %s\n' "$DB_HOST" "$DB_PORT" "$DB_USER" "$DB_NAME" "$f"
  done
  printf '\n   (اجرا نشد. بدون --dry-run دوباره بزن.)\n'
  exit 0
fi

step "بکاپ قبل از تغییر"
BACKUP="/var/backups/monshim-$(date +%F-%H%M%S).sql.gz"
if mkdir -p "$(dirname "$BACKUP")" 2>/dev/null && command -v mysqldump >/dev/null 2>&1; then
  if mysqldump -h "$DB_HOST" -P "$DB_PORT" --protocol=TCP -u "$DB_USER" \
       --single-transaction --routines --triggers "$DB_NAME" 2>/dev/null \
       | gzip > "$BACKUP" 2>/dev/null; then
    ok "بکاپ: $BACKUP ($(du -h "$BACKUP" | cut -f1))"
  else
    printf '⚠️  بکاپ ناموفق بود (ادامه می‌دهیم، ولی خودت دستی بگیر.)\n' >&2
    rm -f "$BACKUP"
  fi
else
  printf '⚠️  /var/backups در دسترس نیست یا mysqldump نصب نیست — بکاپ گرفته نشد.\n' >&2
fi

FAILED=0
for f in "${SQL_FILES[@]}"; do
  step "اجرای $f"
  if [[ -f "$f" ]]; then
    SQL_PATH="$f"
  elif [[ -f "$(dirname "$0")/$f" ]]; then
    SQL_PATH="$(dirname "$0")/$f"
  elif [[ -n "${PROJECT_ROOT:-}" && -f "$PROJECT_ROOT/apps/api/sql/$f" ]]; then
    SQL_PATH="$PROJECT_ROOT/apps/api/sql/$f"
  else
    printf '❌ فایل «%s» پیدا نشد — رد شد.\n' "$f" >&2
    FAILED=$((FAILED + 1))
    continue
  fi

  if mysql "${MYSQL_ARGS[@]}" < "$SQL_PATH"; then
    ok "$f اجرا شد."
  else
    printf '❌ %s شکست خورد — ادامه می‌دهم تا بقیه هم امتحان شوند.\n' "$f" >&2
    FAILED=$((FAILED + 1))
  fi
done

if [[ "$FAILED" -gt 0 ]]; then
  printf '\n⚠️  %d فایل با خطا مواجه شد. پیام‌های mysql در بالا هستند.\n' "$FAILED" >&2
  printf '   جدول خطاهای رایج: بخش ۵ همین راهنما.\n' >&2
fi

step "وضعیت بعد از اجرا"
schema_report

cat <<EOF

────────────────────────────────────────────────────────────
اگر همهٔ جدول‌های لازم OK هستند، از بیرون تست کن:

  curl -i -H "Authorization: Bearer <توکن آرایشگر>" \\
    https://monshiim.ir/api/club/campaigns

باید 200 بدهد، نه 503.

اگر گارد بوت را هم می‌خواهی امتحان کنی:

  pm2 restart $APP_NAME --update-env
  pm2 logs $APP_NAME --lines 200 | grep -i "کمپین پیامک"
────────────────────────────────────────────────────────────
EOF
