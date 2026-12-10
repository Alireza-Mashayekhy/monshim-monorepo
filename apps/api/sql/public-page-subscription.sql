-- «پروفایل اختصاصی» — اشتراک دوره‌ای: دورهٔ رایگان پس از ثبت‌نام + تمدید پولی
--
-- هدف:
--   ۱) ستون `plan_type` روی پلن‌ها تا پلن‌های «پروفایل اختصاصی» از پلن‌های
--       پیامکی موجود جدا شوند (پیش‌فرض `sms` است؛ رفتار پلن‌های فعلی
--       تغییر نمی‌کند)؛
--   ۲) ستون `free_trial_sms_sent_at` روی اشتراک‌ها به‌عنوان کلید idempotency
--       پیامک اطلاع‌رسانی دورهٔ رایگان؛
--   ۳) چهار پلن اشتراک «پروفایل اختصاصی»:
--       • public_page_trial     — رایگان، ۳۰ روز، فقط یک‌بار و خودکار
--       • public_page_monthly   — ۹۹٫۰۰۰ تومان، ۳۰ روز
--       • public_page_quarterly — ۲۵۰٫۰۰۰ تومان، ۹۰ روز
--       • public_page_legacy    — رایگان، ۱۸۰ روز، فقط برای خریداران قبلی
--                                 پکیج یک‌باره (غیرقابل خرید، خودکار)
--
-- این فایل فقط برای محیط production لازم است؛ در بقیهٔ محیط‌ها
-- `synchronize` خود TypeORM ستون‌ها را می‌سازد و پلن‌ها هم در
-- `SubscriptionService.seedPlans` ساخته می‌شوند.
--
-- ⚠️ ترتیب استقرار: این فایل باید **قبل از** استقرار کدِ جدید اجرا شود.
-- هیچ رکورد موجودی تغییر نمی‌کند و هیچ اشتراک/پرداختی دست‌نخورده باقی
-- می‌ماند.

-- ۱) نوع پلن
ALTER TABLE subscription_plans
  ADD COLUMN plan_type VARCHAR(20) NOT NULL DEFAULT 'sms';

-- ۲) کلید idempotency پیامک دورهٔ رایگان
ALTER TABLE user_subscriptions
  ADD COLUMN free_trial_sms_sent_at DATETIME NULL;

-- ۳) پلن‌های اشتراک «پروفایل اختصاصی»
--    `ON DUPLICATE KEY UPDATE` باعث می‌شود اجرای دوبارهٔ این فایل بی‌خطر
--    باشد و فقط مقادیر پلن‌ها را به‌روز کند.
--    ⚠️ نام ستون‌ها `durationDays`، `isActive` و `sortOrder` است (camelCase)،
--    نه snake_case. در این پروژه NamingStrategy وجود ندارد و entity
--    `SubscriptionPlan` برای این سه ستون `name:` نداده است، پس MySQL
--    ستون را دقیقاً با همین نام می‌سازد. نسخهٔ قبلی این فایل
--    `duration_days`/`is_active`/`sort_order` می‌نوشت و INSERT با
--    `ERROR 1054 (42S22): Unknown column 'duration_days' in 'field list'`
--    شکست می‌خورد — یعنی هیچ‌کدام از چهار پلن ساخته نمی‌شد و خرید
--    «پروفایل اختصاصی» کار نمی‌کرد. این ناسازگاری با تست
--    `discount-api.e2e.spec.ts` قفل شده است.
INSERT INTO subscription_plans
  (id, plan_key, name, sms_count, price, `durationDays`, description,
   `isActive`, `sortOrder`, plan_type, created_at, updated_at)
VALUES
  (UUID(), 'public_page_trial',
   'پروفایل اختصاصی رایگان', 0, 0.00, 30,
   'دورهٔ رایگان یک‌ماههٔ پروفایل اختصاصی که پس از ثبت‌نام آرایشگر اعطا می‌شود.',
   1, 10, 'public_page', NOW(6), NOW(6)),
  (UUID(), 'public_page_monthly',
   'تمدید یک‌ماههٔ پروفایل اختصاصی', 0, 99000.00, 30,
   'تمدید یک‌ماههٔ دسترسی به پروفایل اختصاصی آرایشگاه.',
   1, 11, 'public_page', NOW(6), NOW(6)),
  (UUID(), 'public_page_quarterly',
   'تمدید سه‌ماههٔ پروفایل اختصاصی', 0, 250000.00, 90,
   'تمدید سه‌ماههٔ دسترسی به پروفایل اختصاصی آرایشگاه.',
   1, 12, 'public_page', NOW(6), NOW(6)),
  (UUID(), 'public_page_legacy',
   'مهلت انتقالی خریداران قبلی پروفایل اختصاصی', 0, 0.00, 180,
   'مهلت انتقالی ۶ ماهه برای خریداران قبلی پروفایل اختصاصی (غیرقابل خرید).',
   1, 13, 'public_page', NOW(6), NOW(6))
ON DUPLICATE KEY UPDATE
  name = VALUES(name),
  sms_count = VALUES(sms_count),
  price = VALUES(price),
  `durationDays` = VALUES(`durationDays`),
  description = VALUES(description),
  `isActive` = VALUES(`isActive`),
  `sortOrder` = VALUES(`sortOrder`),
  plan_type = VALUES(plan_type);
