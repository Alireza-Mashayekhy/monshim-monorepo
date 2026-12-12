/**
 * ترتیب اجرای فایل‌های `sql/` — تنها منبع حقیقت.
 *
 * چرا فایل جدا؟ چون هم اسکریپت اجراکننده و هم تست از همین فهرست می‌خوانند
 * و تست تأیید می‌کند که **هر فایل موجود در `sql/` در این فهرست هست** (و
 * هیچ فایل ناموجودی در فهرست نیست). اگر کسی فایل جدیدی به `sql/` اضافه کند
 * و این‌جا نیاورد، تست قرمز می‌شود — به‌جای اینکه آن فایل در production
 * بی‌صدا جا بماند.
 *
 * ترتیب از وابستگی‌های واقعی (FOREIGN KEY و ALTER روی جدولی که فایل دیگری
 * می‌سازد) استخراج شده و در `sql/README-ORDER.md` مستند است.
 *
 * `requires`: جدول‌هایی که باید موجود باشند، وگرنه فایل رد می‌شود.
 * `skipIfColumn`: اگر ستون موجود باشد فایل عملاً کاری ندارد (رد می‌شود).
 */

'use strict';

const STEPS = [
  // ── گام ۰: جدول‌های پایه — از هیچ فایل sql/ ساخته نمی‌شوند
  {
    base: true,
    tables: [
      'user',
      'bookings',
      'barber_profile',
      'subscription_plans',
      'user_subscriptions',
      'cities',
      'provinces',
    ],
  },

  // ── گام ۱: آرایشگر (barber_profile)
  // مرگبار: بدون این ستون سرویس بالا نمی‌آید → اول از همه.
  { file: 'barber-visibility.sql', requires: ['barber_profile'] },
  { file: 'barber-contact-location.sql', requires: ['barber_profile'] },
  { file: 'barber-profile-updated-at.sql', requires: ['barber_profile'] },
  // بدون گارد و حیاتی — پروفایل با ER_BAD_FIELD_ERROR می‌شکند.
  { file: 'slot-interval-minutes.sql', requires: ['barber_profile'] },

  // ── گام ۲: رزرو و صفحهٔ عمومی (bookings + barber_profile)
  // ترتیب اجباری به‌خاطر ارجاع ستون‌ها در UPDATE:
  //   ۱) booking-manual-columns ← ستون deposit_paid_at را می‌سازد
  //   ۲) public-page            ← ستون online_paid_at و slug را می‌سازد و در UPDATE به deposit_paid_at ارجاع می‌دهد
  //   ۳) deposit-link-and-slot-holds ← در UPDATE به online_paid_at ارجاع می‌دهد
  { file: 'booking-cancellation-refunds.sql', requires: ['bookings'] },
  { file: 'booking-manual-columns.sql', requires: ['bookings'] },
  { file: 'public-page.sql', requires: ['barber_profile', 'bookings'] },
  { file: 'deposit-link-and-slot-holds.sql', requires: ['bookings'] },

  // ── گام ۳: اشتراک و پرداخت
  { file: 'user-national-code.sql', requires: ['user'] },
  { file: 'user-subscription-reserved.sql', requires: ['user_subscriptions'] },
  {
    file: 'public-page-subscription.sql',
    requires: ['subscription_plans', 'user_subscriptions'],
  },
  { file: 'public-page-expiry-reminder.sql', requires: ['user_subscriptions'] },
  { file: 'sms-usage-ledger.sql', requires: ['user_subscriptions'] },

  // ── گام ۴: کد تخفیف
  { file: 'public-page-discounts.sql', requires: [] },
  {
    file: 'public-page-discount-starts-at-migration.sql',
    requires: ['public_page_discounts'],
  },
  /*
   * ⛔️ ستون applicable_plan_ids داخل public-page-discounts.sql هم هست؛ این
   *    فایل فقط برای دیتابیسی لازم است که جدولش از قبل بدون آن ستون بوده.
   *
   * ⚠️ باگ production: اجراکنندهٔ قبلی بعد از `public-page-discounts.sql`
   *    ستون‌های *متن* `CREATE TABLE` را در cache می‌ریخت و فکر می‌کرد این
   *    ستون هست، پس این گام را skip می‌کرد — در حالی که `CREATE TABLE IF
   *    NOT EXISTS` روی جدول موجود هیچ ستونی اضافه نمی‌کند. نتیجه:
   *      Unknown column 'PublicPageDiscount.applicable_plan_ids' → ۵۰۳
   *    حالا `skipIfColumn` فقط از INFORMATION_SCHEMA خوانده می‌شود و
   *    `public-page-discount-plan-scope.sql` هم خودش گارد دارد (idempotent).
   */
  {
    file: 'public-page-discount-plan-scope.sql',
    requires: ['public_page_discounts'],
    skipIfColumn: {
      table: 'public_page_discounts',
      column: 'applicable_plan_ids',
    },
  },
  /*
   * بقیهٔ ستون‌های entity روی جدول‌های *قدیمی*: همین باگ برای ستون بعدی
   * (`expires_at`، `purpose`، `payment_id`، …) هم تکرار می‌شد و همان ۵۰۳ را
   * می‌داد. این فایل همه را با گارد `INFORMATION_SCHEMA` می‌پوشاند؛ افزودنی
   * و idempotent است و هیچ داده‌ای را تغییر نمی‌دهد.
   */
  {
    file: 'public-page-discounts-legacy-columns.sql',
    requires: ['public_page_discounts'],
  },

  // ── گام ۵: باشگاه مشتریان — ترتیب اجباری به‌خاطر FOREIGN KEY
  { file: 'club-customers.sql', requires: [] },
  { file: 'club-customers-birth-date.sql', requires: ['club_customers'] },
  /*
   * مهاجرت جدول قدیمی: firstName/lastName را به fullName تبدیل می‌کند و بعد
   * ستون‌های قدیمی را **حذف** می‌کند.
   *
   * ⚠️ این تنها فایلی است که داده حذف می‌کند. `skipIfColumn: fullName` کافی
   * نیست: اگر کسی دستی `fullName` را اضافه کرده باشد، ستون‌های قدیمی هنوز
   * هستند و باید مهاجرت انجام شود. برعکس، اگر `firstName` دیگر نباشد، فایل
   * کاری ندارد و نباید اجرا شود — وگرنه `DROP COLUMN` روی ستون ناموجود
   * خطا می‌دهد.
   *
   * پس شرط درست «ستون قدیمی وجود دارد؟» است، نه «ستون جدید وجود دارد؟».
   */
  {
    file: 'club-customers-full-name.sql',
    requires: ['club_customers'],
    requireColumn: { table: 'club_customers', column: 'firstName' },
  },
  { file: 'club-sms-campaigns.sql', requires: ['barber_profile'] },
  /*
   * این فایل **خودش** `club_automatic_sms_settings` و `_logs` را می‌سازد، پس
   * نمی‌تواند آن‌ها را پیش‌نیاز بگیرد (باگ واقعی: در نسخهٔ اول همین اشتباه
   * بود و فایل همیشه رد می‌شد). فقط به `club_customers` نیاز دارد که برای
   * FK استفاده می‌کند و `club-customers.sql` بالاتر ساخته است.
   * FK داخل گارد وجودی است، پس اگر club_customers نبود هم فایل نمی‌شکند.
   */
  { file: 'club-automatic-sms.sql', requires: [] },
  {
    file: 'club-schema-hardening.sql',
    requires: [
      'customer_groups',
      'club_customers',
      'club_sms_campaigns',
      'club_automatic_sms_settings',
      'club_automatic_sms_logs',
    ],
  },

  // ── گام ۶: بقیه
  { file: 'blog.sql', requires: [] },
];

module.exports = { STEPS };
