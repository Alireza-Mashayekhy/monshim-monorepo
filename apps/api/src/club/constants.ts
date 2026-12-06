export const DEFAULT_CUSTOMER_GROUPS = [
  'همکار',
  'کارکنان',
  'بستگان',
  'سازمانی',
  'مشتریان مهم',
] as const;

/**
 * وضعیت‌های کمپین ارسال گروهی پیامک (باشگاه مشتریان).
 *
 * جریان: `pending` (ارسال‌شده توسط آرایشگر، در انتظار تأیید ادمین) → با
 * تأیید `sending` → `sent` یا ردِ سرویس `failed`؛ ردِ ادمین → `rejected`.
 * `failed` با «تلاش مجدد» ادمین دوباره `sending` می‌شود.
 */
export const SMS_CAMPAIGN_STATUSES = [
  'pending',
  'sending',
  'sent',
  'rejected',
  'failed',
] as const;

export type SmsCampaignStatus = (typeof SMS_CAMPAIGN_STATUSES)[number];

/** سقف مستندات SMS.ir برای تعداد شمارهٔ مقصد هر درخواست bulk. */
export const SMS_CAMPAIGN_MAX_RECIPIENTS = 100;

/** سقف طول متن پیامک کمپین (کاراکتر). */
export const SMS_CAMPAIGN_MAX_MESSAGE_LENGTH = 1000;
