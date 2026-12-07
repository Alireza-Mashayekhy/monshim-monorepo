import type { PublicPageDiscountQuote } from './types';

/**
 * جداسازی نتیجهٔ استعلام کد تخفیف روی چند پلن.
 *
 * ## چرا این تابع وجود دارد
 * `DiscountCodeBox` برای هر پلن هم‌زمان استعلام می‌فرستد. وقتی کد
 * «مخصوص یک پلن» است، بقیهٔ استعلام‌ها **به‌درستی** رد می‌شوند. منطق
 * «کدام پلن‌ها تخفیف گرفتند» باید خالص و تست‌پذیر باشد؛ اگر داخل
 * کامپوننت بماند، تنها راه تستش رندر کردن کل باکس و شبیه‌سازی شبکه است.
 *
 * @param settled خروجی `Promise.allSettled`
 * @param plans فهرست پلن‌ها **به همان ترتیبی که استعلام شد**
 */
export function splitDiscountQuotes<
  TPlan extends { id: string },
  TResponse extends { data: PublicPageDiscountQuote },
>(
  settled: PromiseSettledResult<TResponse>[],
  plans: TPlan[],
): {
  /** شناسهٔ پلن‌هایی که کد رویشان معتبر است، به ترتیب `plans`. */
  allowedPlanIds: string[];
  /** نقشهٔ شناسهٔ پلن → استعلام؛ فقط پلن‌های مجاز. */
  quotes: Record<string, PublicPageDiscountQuote>;
  /** آیا کد فقط روی بخشی از پلن‌ها معتبر است؟ */
  partial: boolean;
  /** اولین خطا — برای نمایش پیام دقیق سرور وقتی هیچ پلنی جواب نداد. */
  firstRejection: unknown;
} {
  const quotes: Record<string, PublicPageDiscountQuote> = {};
  let firstRejection: unknown;

  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      const plan = plans[index];
      // محافظ در برابر ناهم‌ترازی طول‌ها (مثلاً اگر plans وسط کار عوض شود)
      if (plan) quotes[plan.id] = result.value.data;
    } else if (firstRejection === undefined) {
      firstRejection = result.reason;
    }
  });

  /*
   * ترتیب از `plans` خوانده می‌شود، نه از `Object.keys(quotes)`: ترتیب
   * کلیدهای شیء در جاوااسکریپت برای شناسه‌های UUID قابل اتکا نیست و
   * «پلن اول» باید همانی باشد که کاربر در صفحه اول می‌بیند.
   */
  const allowedPlanIds = plans
    .map(plan => plan.id)
    .filter(id => quotes[id] !== undefined);

  return {
    allowedPlanIds,
    quotes,
    partial: allowedPlanIds.length > 0 && allowedPlanIds.length < plans.length,
    firstRejection,
  };
}
