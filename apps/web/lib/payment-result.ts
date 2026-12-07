/**
 * مقصد و برچسب دکمهٔ صفحهٔ «نتیجهٔ پرداخت» (`/panel/payment/callback`).
 *
 * چرا ماژول جداست؟ این تصمیم یک قاعدهٔ محصولی است (هر پرداخت موفق باید کاربر
 * را به همان صفحه‌ای ببرد که پول داده است) و یک بار هم اشتباه از آب درآمده:
 * خرید «صفحهٔ اختصاصی» کاربر را به صفحهٔ پروفایل/پرداخت عمومی می‌فرستاد.
 * جدا کردن آن از JSX باعث می‌شود قاعده با تست خالص قفل شود و تغییر ناخواسته‌ی
 * یک `case` بی‌سروصدا رد نشود.
 *
 * نکتهٔ مهم (باگ واقعی که همین‌جا رفع شده): `purpose` فقط از **query string**
 * می‌آمد. اگر آن پارامتر در URL نبود (ریدایرکت ناقص، لینک دستی، کش قدیمی)،
 * `switch` به `default` می‌افتاد و آرایشگری که پکیج صفحهٔ اختصاصی خریده بود
 * به صفحهٔ اصلی پنل می‌رفت. الان `resolveFromPath` مسیر موجود در URL را هم
 * می‌خواند تا مقصد حتی بدون `purpose` درست باشد.
 */

export type PaymentPurposeValue =
  | 'SUBSCRIPTION'
  | 'BOOKING'
  | 'WALLET'
  | 'PUBLIC_PAGE';

export interface PaymentDestination {
  href: string;
  label: string;
}

/** مقصد پیش‌فرض وقتی هیچ سرنخی از نوع پرداخت در دست نیست. */
const FALLBACK_DESTINATION: PaymentDestination = {
  href: '/panel/home',
  label: 'بازگشت به صفحه اصلی',
};

const PURPOSE_DESTINATIONS: Record<PaymentPurposeValue, PaymentDestination> = {
  SUBSCRIPTION: {
    href: '/dashboard/subscription',
    label: 'مشاهده اشتراک در داشبورد',
  },
  BOOKING: {
    href: '/panel/appointments',
    label: 'مشاهده لیست نوبت‌های من',
  },
  WALLET: {
    href: '/dashboard/financial',
    label: 'مشاهده موجودی کیف پول',
  },
  // خرید/تمدید «صفحهٔ اختصاصی» — باید کاربر را به داشبورد همان صفحه ببرد،
  // نه به پروفایل یا صفحهٔ اصلی.
  PUBLIC_PAGE: {
    href: '/dashboard/public-page',
    label: 'مشاهده صفحهٔ اختصاصی در داشبورد',
  },
};

const PURPOSE_LABELS: Record<PaymentPurposeValue, string> = {
  SUBSCRIPTION: 'خرید اشتراک سالن زیبایی',
  BOOKING: 'رزرو آنلاین نوبت آرایشگاه',
  WALLET: 'شارژ آنلاین کیف پول',
  PUBLIC_PAGE: 'خرید صفحهٔ اختصاصی آرایشگاه',
};

const KNOWN_PURPOSES = Object.keys(PURPOSE_DESTINATIONS) as PaymentPurposeValue[];

/** آیا رشتهٔ داده‌شده یکی از مقادیر شناخته‌شدهٔ `PaymentPurpose` است؟ */
export function isPaymentPurpose(
  value: string | null | undefined,
): value is PaymentPurposeValue {
  return KNOWN_PURPOSES.includes(value as PaymentPurposeValue);
}

/**
 * حدسِ نوع پرداخت از مسیر صفحهٔ بازگشت.
 *
 * بعضی مسیرها خودشان نوع پرداخت را مشخص می‌کنند (صفحهٔ صورت‌حساب بیعانه =
 * `BOOKING`) و بعضی خالی هستند. اگر هیچ سرنخی نبود `null` برمی‌گردد تا مقصد
 * پیش‌فرض استفاده شود.
 */
export function resolvePurposeFromPath(
  pathname: string | null | undefined,
): PaymentPurposeValue | null {
  if (!pathname) return null;
  const path = pathname.split('?')[0]?.split('#')[0] ?? '';
  if (path === '/deposit' || path.startsWith('/deposit/')) return 'BOOKING';
  return null;
}

/**
 * انتخاب نوع پرداخت مؤثر: اول مقدار معتبرِ query string، بعد حدس از مسیر.
 */
export function resolvePaymentPurpose(
  rawPurpose: string | null | undefined,
  pathname?: string | null,
): PaymentPurposeValue | null {
  if (isPaymentPurpose(rawPurpose)) return rawPurpose;
  return resolvePurposeFromPath(pathname);
}

/** مقصد دکمهٔ اقدام اصلی صفحهٔ پرداخت موفق. */
export function getPaymentDestination(
  purpose: PaymentPurposeValue | null | undefined,
): PaymentDestination {
  if (isPaymentPurpose(purpose)) return PURPOSE_DESTINATIONS[purpose];
  return FALLBACK_DESTINATION;
}

/** برچسب «بابتِ» در رسید پرداخت. */
export function getPaymentPurposeLabel(
  purpose: PaymentPurposeValue | null | undefined,
): string {
  if (isPaymentPurpose(purpose)) return PURPOSE_LABELS[purpose];
  return 'پرداخت اینترنتی منشیم';
}
