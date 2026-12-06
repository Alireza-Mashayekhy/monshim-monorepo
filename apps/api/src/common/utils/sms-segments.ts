/**
 * شمارش تعداد پیامک لازم برای یک متن — بر اساس همان قاعده‌ای که SMS.ir
 * (و همهٔ اپراتورها) روی حساب کاربر محاسبه می‌کنند:
 *
 *  • اگر همهٔ کاراکترها در الفبای GSM-7 باشند (لاتین و نمادهای استاندارد):
 *      - پیامک تک‌بخش: ۱۶۰ کاراکتر
 *      - پیامک چندبخشی: ۱۵۳ کاراکتر برای هر بخش (۷ کاراکتر به هدر چندبخشی می‌رود)
 *      - کاراکترهای extension مانند `[ ] ^ { } ~ | \` و `€` دو واحدی‌اند.
 *  • اگر حتی یک کاراکتر خارج از GSM-7 باشد (فارسی، عربی، ایموجی، ...) کل
 *    متن UCS-2 حساب می‌شود:
 *      - پیامک تک‌بخش: ۷۰ واحد
 *      - پیامک چندبخشی: ۶۷ واحد برای هر بخش
 *      - طول = واحد UTF-16 رشته؛ ایموجی (جفت جایگزین) دو واحد است.
 *
 * متن مانند ارسال واقعی (`SmsIrService.sendBulk`) ابتدا trim می‌شود تا شمارش
 * با متنی که واقعاً ارسال می‌شود یکی باشد. این تابع خالص است؛ نسخهٔ فرانت در
 * `apps/web/services/features/sms-campaigns/types.ts` همین قواعد را دارد.
 */

/** کاراکترهای extension (دو واحدی) در الفبای GSM-7. */
const GSM7_EXTENDED = new Set(['^', '{', '}', '\\', '[', '~', ']', '|', '€']);

/** الفبای پیش‌فرض GSM-7 (ETSI GSM 03.38) شامل LF/CR. */
const GSM7_BASIC = new Set([
  ...'@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
]);

/** تعداد پیامک لازم برای متن؛ متنِ خالی (پس از trim) صفر پیامک. */
export function countSmsSegments(raw: string): number {
  const text = raw.trim();
  if (!text) return 0;

  let gsmLength = 0;
  let isGsm = true;
  for (const char of text) {
    if (GSM7_EXTENDED.has(char)) gsmLength += 2;
    else if (GSM7_BASIC.has(char)) gsmLength += 1;
    else {
      isGsm = false;
      break;
    }
  }

  if (isGsm) {
    return gsmLength <= 160 ? 1 : Math.ceil(gsmLength / 153);
  }

  const length = text.length;
  return length <= 70 ? 1 : Math.ceil(length / 67);
}
