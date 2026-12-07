/**
 * متن‌های پیش‌فرض پیامک تولد و ترمیم.
 *
 * چرا در بک‌اند و نه فقط فرانت؟ چون متن باید «سرویس‌سمت» رندر شود:
 * گیرندگان در لحظهٔ ارسال از پایگاه داده خوانده می‌شوند و ادمین هم باید
 * همان متنِ نهایی را در صفحهٔ تأیید ببیند. اگر متن فقط در فرانت بود،
 * هر تغییر فرانت/کش، متنِ ارسال‌شده را عوض می‌کرد.
 */

/**
 * جای‌نگهدارهای مجاز در متن.
 *
 * ⚠️ عمداً فقط سه جای‌نگهدار داریم. هر جای‌نگهدار بیشتر یعنی سطح تماس
 * بیشتر برای خطای «متغیر ناشناخته» در متنِ ارسالی، و هیچ‌کدام از این سه
 * دادهٔ حساسی نیست: نام همان چیزی است که در باشگاه دیده می‌شود و نام
 * سالن هم عمومی است.
 */
export const TEMPLATE_PLACEHOLDERS = {
  /** نام مشتری — از `club_customers.fullName` */
  customerName: 'نام مشتری',
  /** نام سالن — از پروفایل آرایشگر */
  salonName: 'نام سالن',
  /** فقط در متن ترمیم: تاریخ آخرین مراجعه (شمسی) */
  lastVisit: 'آخرین مراجعه',
} as const;

export type TemplatePlaceholder = keyof typeof TEMPLATE_PLACEHOLDERS;

/**
 * الگوی عمومی جای‌نگهدار: `{{customerName}}`
 *
 * ⚠️ عمداً `[a-zA-Z]+` نیست. با آن، `{{نام}}` اصلاً «جای‌نگهدار» شناخته
 * نمی‌شد و اعتبارسنجی بی‌صدا رد می‌کرد — یعنی متن خام `{{نام}}` برای
 * مشتری می‌رفت. حالا هر چیزی بین دو جفت آکولاد یک جای‌نگهدار است و اگر
 * مجاز نباشد با ۴۰۰ رد می‌شود.
 *
 * `[^{}\s]+` تا آکولادِ تودرتو یا فاصلهٔ اضافی، الگو را نشکند.
 */
const PLACEHOLDER_RE = /\{\{\s*([^{}\s]+)\s*\}\}/g;

/**
 * جای‌نگهدارهای ناشناخته در یک متن را برمی‌گرداند (`{{foo}}` → `foo`).
 *
 * چرا لازم است؟ اگر آرایشگر `{{نام}}` بنویسد، پیامک با همان `{{نام}}`
 * خام به مشتری می‌رود — بدترین حالت ممکن برای اعتماد. اعتبارسنجی DTO
 * این را قبل از ثبت رد می‌کند و تست‌ها هم همین تابع را می‌سنجند.
 */
export function findUnknownPlaceholders(
  text: string,
  allowed: readonly TemplatePlaceholder[] = Object.keys(
    TEMPLATE_PLACEHOLDERS,
  ) as TemplatePlaceholder[],
): string[] {
  const allowedSet = new Set<string>(allowed);
  const unknown = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER_RE)) {
    const name = match[1];
    if (!allowedSet.has(name)) unknown.add(name);
  }
  return [...unknown];
}

/** جای‌نگهدارهای استفاده‌شده در متن (برای پیش‌نمایش «چه چیزی جایگزین می‌شود»). */
export function usedPlaceholders(text: string): string[] {
  const used = new Set<string>();
  for (const match of text.matchAll(PLACEHOLDER_RE)) used.add(match[1]);
  return [...used];
}

/**
 * رندر متن با مقادیر داده‌شده.
 *
 * جای‌نگهدارِ بدون مقدار، **خالی** نمی‌شود: متن خام باقی می‌ماند و
 * `findUnknownPlaceholders`/`usedPlaceholders` در مسیر اعتبارسنجی جلوی
 * آن را می‌گیرد. این عمدی است تا اگر روزی مسیری مقدار را از دست داد،
 * پیامکِ ناقص اما قابل‌تشخیص برود، نه پیامکِ بی‌معنا مثل «سلام ، تولدت».
 */
export function renderTemplate(
  text: string,
  values: Partial<Record<TemplatePlaceholder, string>>,
): string {
  return text.replace(PLACEHOLDER_RE, (whole, rawName: string) => {
    const key = rawName as TemplatePlaceholder;
    const value = values[key];
    return value === undefined || value === null ? whole : value;
  });
}

/** متن‌های پیش‌فرض — فارسی، کوتاه (یک پیامک) و با یک جای‌نگهدار. */
export const DEFAULT_BIRTHDAY_TEMPLATE =
  '{{customerName}} عزیز، تولدت مبارک! 🎂 از طرف {{salonName}} بهترین‌ها را برایت آرزو می‌کنیم.';

export const DEFAULT_WINBACK_TEMPLATE =
  '{{customerName}} عزیز، دلمان برایت تنگ شده! آخرین مراجعه‌ات {{lastVisit}} بود. یک وقت دلخواه انتخاب کن تا دوباره ببینیمت. — {{salonName}}';

/**
 * پیش‌نمایشِ متن پیش‌فرض برای دکمهٔ «بازگردانی به پیش‌فرض» در پنل.
 * مقادیر نمونه‌اند تا آرایشگر شکل نهایی را ببیند.
 */
export const TEMPLATE_PREVIEW_VALUES: Record<TemplatePlaceholder, string> = {
  customerName: 'سارا',
  salonName: 'سالن آرامش',
  lastVisit: '۱۴۰۴/۰۵/۱۲',
};
