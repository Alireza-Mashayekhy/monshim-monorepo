/** انواع پیامک خودکار باشگاه مشتریان. */
export const CLUB_AUTOMATIC_SMS_KINDS = ['birthday', 'winback'] as const;
export type ClubAutomaticSmsKind = (typeof CLUB_AUTOMATIC_SMS_KINDS)[number];

export const CLUB_AUTOMATIC_SMS_KIND_LABELS: Record<
  ClubAutomaticSmsKind,
  string
> = {
  birthday: 'پیامک تولد',
  winback: 'پیامک ترمیم',
};

/** حداقل/حداکثر متن پیامک خودکار (کاراکتر). */
export const AUTOMATIC_SMS_MIN_MESSAGE_LENGTH = 5;
export const AUTOMATIC_SMS_MAX_MESSAGE_LENGTH = 500;

/** ساعت ارسال روزانه (ساعت محلی سالن). */
export const AUTOMATIC_SMS_SEND_HOUR = 9;

/**
 * سقف خروجی روزانه برای هر آرایشگر (تعداد گیرنده) — سقف ضدِ اشتباه.
 *
 * چرا سقف؟ اگر تاریخ تولد مشتری‌ها یکسان وارد شده باشد (مثلاً همه
 * `1990-01-01`)، یک اجرای تولد می‌تواند کل مشتریان باشگاه را یک‌جا
 * پیامک کند. این سقف جلوی «صورتحساب غافلگیرکننده» را می‌گیرد؛ آرایشگر
 * خودش متن را می‌نویسد و انتظار ارسال انبوه ندارد.
 *
 * ترمیم هم سقف جداگانه ندارد چون تاریخ ارسالش را خودش انتخاب می‌کند و
 * تعداد گیرندگان همان لحظه در پیش‌نمایش نشان داده می‌شود.
 */
export const AUTOMATIC_SMS_DAILY_CAP = 100;

/** حداقل فاصلهٔ مجاز از آخرین مراجعه برای ترمیم (روز) — صفر = بدون شرط. */
export const WINBACK_MIN_DAYS_MIN = 0;
export const WINBACK_MIN_DAYS_MAX = 365;

/** روز اجرای ترمیم در ماه — حداکثر ۲۸ به دلیل ماه‌های کوتاه. */
export const WINBACK_DAY_OF_MONTH_MIN = 1;
export const WINBACK_DAY_OF_MONTH_MAX = 28;
