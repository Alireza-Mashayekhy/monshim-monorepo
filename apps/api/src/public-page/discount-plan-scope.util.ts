import { BadRequestException } from '@nestjs/common';

import type { DiscountApplicableTo } from './constants';

/**
 * اعتبارسنجی و نرمال‌سازی «پلن‌های مجاز» یک کد تخفیف.
 *
 * ## چرا اینجا و جدا؟
 * این قاعده سه لبهٔ تیز دارد که همه‌شان سکوتِ خطرناک دارند:
 *
 *  ۱. **کد برای پلن صفحهٔ اختصاصی، ولی پلن اشتراک پیامکی** — اگر رد
 *     نشود، ادمین فکر می‌کند کد را محدود کرده، اما کد روی هیچ خریدی کار
 *     نمی‌کند و تنها بعد از اولین شکایت کاربر معلوم می‌شود.
 *  ۲. **شناسهٔ پلنی که وجود ندارد/غیرفعال است** — کد ذخیره می‌شود ولی
 *     همیشه «معتبر نیست» می‌دهد.
 *  ۳. **آرایهٔ خالی** — معنایش «هیچ پلنی» نیست، بلکه «همهٔ پلن‌ها»
 *     (سازگاری با رفتار قبل از این قابلیت).
 *
 * برای همین یک تابع خالص است تا بدون HTTP هم تست شود.
 */

/** حداقل اطلاعاتی که برای اعتبارسنجی از پلن لازم است. */
export interface DiscountPlanSnapshot {
  id: string;
  planType: string;
  isActive: boolean;
  name: string;
}

export const DISCOUNT_PLANS_EMPTY_MESSAGE =
  'هیچ پلنی برای محدودکردن کد انتخاب نشده است؛ یا پلن‌ها را انتخاب کنید یا گزینهٔ «همهٔ پلن‌ها» را بگذارید.';

export const DISCOUNT_PLAN_TYPE_MISMATCH_MESSAGE =
  'یکی از پلن‌های انتخاب‌شده با نوع کاربرد این کد سازگار نیست';

export const DISCOUNT_PLAN_NOT_FOUND_MESSAGE =
  'یکی از پلن‌های انتخاب‌شده پیدا نشد یا غیرفعال است';

/**
 * نرمال‌سازی: آرایهٔ خالی/تهی → `null` (= همهٔ پلن‌ها).
 *
 * `undefined` و `null` هر دو `null` می‌شوند تا ستون دیتابیس مقدار یگانه
 * داشته باشد (نه گاهی `[]` و گاهی `null`).
 */
export function normalizeApplicablePlanIds(
  value: string[] | null | undefined,
): string[] | null {
  if (!value || value.length === 0) return null;
  // حذف تکراری‌ها با حفظ ترتیب — یکتایی در DTO هم هست، ولی سرویس نباید
  // به لایهٔ بالا اعتماد کند (مثلاً وقتی از مسیر دیگری صدا زده شود).
  return [...new Set(value)];
}

/**
 * پلن‌هایی که `applicableTo` باید با آن‌ها بخواند.
 *
 * `BOTH` هر دو نوع را می‌پذیرد؛ `SUBSCRIPTION` فقط پلن پیامکی و
 * `PUBLIC_PAGE` فقط پلن صفحهٔ اختصاصی.
 */
export function allowedPlanTypesFor(
  applicableTo: DiscountApplicableTo,
): string[] {
  if (applicableTo === 'SUBSCRIPTION') return ['sms'];
  if (applicableTo === 'PUBLIC_PAGE') return ['public_page'];
  return ['sms', 'public_page'];
}

/**
 * اعتبارسنجی فهرست پلن‌ها در برابر پلن‌های واقعی دیتابیس.
 *
 * @param planIds خروجی `normalizeApplicablePlanIds` (یا `null`)
 * @param plans پلن‌هایی که caller با `id IN (...)` خوانده است
 * @param applicableTo کاربرد کد (برای خواندن نوع پلن)
 * @returns فهرست نرمال‌شده (همان ورودی یا `null`)
 */
export function assertDiscountPlansValid(
  planIds: string[] | null,
  plans: DiscountPlanSnapshot[],
  applicableTo: DiscountApplicableTo,
): string[] | null {
  if (planIds === null) return null;

  const allowedTypes = allowedPlanTypesFor(applicableTo);
  const byId = new Map(plans.map(plan => [plan.id, plan]));

  for (const planId of planIds) {
    const plan = byId.get(planId);
    if (!plan) {
      throw new BadRequestException(DISCOUNT_PLAN_NOT_FOUND_MESSAGE);
    }
    /*
     * ⚠️ غیرفعال بودن پلن هم رد می‌شود: کدی که فقط روی یک پلن غیرفعال
     * کار می‌کند، در عمل هیچ‌وقت قابل استفاده نیست ونگه‌داشتنش فقط
     * انتظار نادرست می‌سازد.
     */
    if (!plan.isActive) {
      throw new BadRequestException(
        `پلن «${plan.name}» غیرفعال است و کد تخفیف نمی‌تواند روی آن محدود شود`,
      );
    }
    if (!allowedTypes.includes(plan.planType)) {
      throw new BadRequestException(DISCOUNT_PLAN_TYPE_MISMATCH_MESSAGE);
    }
  }

  return planIds;
}

/**
 * آیا این پلن مشمول کد است؟ (حلقهٔ داغ `getDiscountQuote`)
 *
 * `applicablePlanIds === null` یعنی «همهٔ پلن‌ها» — رفتار کدهای قدیمی.
 */
export function isPlanAllowedByDiscount(
  applicablePlanIds: string[] | null | undefined,
  planId: string,
): boolean {
  if (!applicablePlanIds || applicablePlanIds.length === 0) return true;
  return applicablePlanIds.includes(planId);
}

/** پیام خطای «کد مخصوص پلن دیگری است» — همان چیزی که کاربر نهایی می‌بیند. */
export function planMismatchMessage(planName?: string | null): string {
  return planName
    ? `این کد تخفیف مخصوص پلن «${planName}» است و برای پلن انتخاب‌شده معتبر نیست`
    : 'این کد تخفیف برای پلن انتخاب‌شده معتبر نیست';
}
