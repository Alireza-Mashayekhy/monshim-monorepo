/**
 * خلاصهٔ وضعیت اشتراک «پروفایل اختصاصی» — **تابع خالص** بدون وابستگی به Nest،
 * دیتابیس یا cron.
 *
 * چرا جدا؟ `user-subscription.service.ts` ماژول `@nestjs/schedule` را import
 * می‌کند و برخی تست‌ها (مثلاً تست‌های barber) آن را mock نمی‌کنند؛ منطق
 * خلاصه‌سازی باید بدون کشیدنِ آن زنجیره قابل استفاده و تست باشد تا پنل مدیریت
 * و داشبورد دقیقاً همان نتیجه‌ای را ببینند که این تابع تولید می‌کند.
 */
import { PUBLIC_PAGE_TRIAL_PLAN_KEY } from './constants';
import {
  UserSubscription,
  UserSubscriptionStatus,
} from './entities/user-subscription.entity';

/**
 * وضعیت نمایشیِ اشتراک — مشتق از بازهٔ زمانی، نه فقط `status` خام دیتابیس:
 *
 * `active`: وضعیت ACTIVE و داخل بازهٔ startDate تا endDate.
 * `scheduled`: وضعیت ACTIVE اما startDate هنوز نرسیده (تمدید صف‌شده).
 * `expired`: منقضی‌شده.
 */
export type PublicPageSubscriptionDisplayStatus =
  'active' | 'scheduled' | 'expired';

export interface PublicPageSubscriptionSummary {
  id: string;
  planId: string;
  planKey: string | null;
  planName: string;
  isFreeTrial: boolean;
  price: number;
  startDate: string;
  endDate: string;
  status: string;
  /** وضعیت نمایشیِ مشتق از بازهٔ زمانی (برای نمایش یکپارچه در فرانت). */
  display: PublicPageSubscriptionDisplayStatus;
  /**
   * تاریخ پایانِ **مجموع** زنجیرهٔ تمدیدها (فقط وقتی اشتراک فعال است پر می‌شود).
   *
   * چرا لازم است؟ هر بار خرید/تمدید، ردیف تازه‌ای با
   * `startDate = endDate` دورهٔ قبلی ثبت می‌شود؛ یعنی دیتابیس درست جمع
   * می‌زند اما `endDate` هر ردیف فقط پایان **همان** دوره است. داشبورد قبلاً
   * همین یک ردیف را نشان می‌داد، پس کاربری که ۱ ماه از اشتراکش مانده بود و
   * پلن ۳ ماهه می‌خرید، «۱ ماه» می‌دید نه «۴ ماه».
   *
   * مقدار = `endDate` آخرین ردیفِ زنجیرهٔ پیوستهٔ ACTIVE که از همین ردیف
   * شروع می‌شود. وقتی تمدیدی صف نشده باشد، دقیقاً برابر `endDate` است.
   */
  stackedEndDate?: string;
  /** تعداد دوره‌های پیوستهٔ فعال در زنجیره (۱ = بدون تمدید صف‌شده). */
  stackedTerms?: number;
}

function toDateSafe(value: Date | string | null | undefined): Date {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

export function isPublicPageSubscriptionInWindow(
  subscription: Pick<UserSubscription, 'status' | 'startDate' | 'endDate'>,
  now: Date,
): boolean {
  const start = toDateSafe(subscription.startDate);
  const end = toDateSafe(subscription.endDate);
  return (
    subscription.status === UserSubscriptionStatus.ACTIVE &&
    start <= now &&
    now < end
  );
}

/**
 * تلورانس «پیوستگی» دو دوره.
 *
 * `startDate` ردیف تمدید دقیقاً از `endDate` ردیف قبلی کپی می‌شود، اما ستون
 * `datetime` دیتابیس ثانیه‌های کسری را نگه نمی‌دارد؛ یک ثانیه اختلاف ممکن است
 * به‌خاطر گرد/برش ایجاد شود. برای نمایش «مجموع اعتبار» این اختلاف نباید زنجیره
 * را قطع کند.
 */
const CONTIGUITY_TOLERANCE_MS = 1000;

export interface PublicPageStackedValidity {
  /** پایان آخرین دورهٔ پیوسته (اگر تمدیدی نباشد، همان پایان دورهٔ جاری) */
  endDate: Date;
  /** تعداد دوره‌های پیوسته (۱ = فقط دورهٔ جاری) */
  terms: number;
}

/**
 * «مجموع اعتبار» یک زنجیرهٔ تمدید.
 *
 * هر خرید/تمدید ردیف تازه‌ای با `startDate = endDate` دورهٔ قبلی می‌سازد، پس
 * اعتبار واقعی کاربر تا پایان **آخرین** ردیفِ پیوستهٔ ACTIVE است، نه پایان
 * ردیفی که همین حالا در بازه است. مثال (همان سناریوی گزارش‌شده):
 *
 *   دورهٔ جاری: [۱ مهر ← ۱ آبان]   (۱ ماه مانده)
 *   خرید ۳ ماهه: [۱ آبان ← ۱ بهمن]
 *   ⇒ خروجی: پایان ۱ بهمن (۴ ماه از امروز)، terms = ۲
 *
 * فقط ردیف‌های `ACTIVE` زنجیره را می‌سازند (ردیف بسته‌شدهٔ قدیمی نباید اعتبار
 * اضافه کند) و پیوستگی با تلورانس یک‌ثانیه‌ای بررسی می‌شود تا یک شکاف واقعی
 * (تمدید بعد از انقضا) به‌اشتباه جمع نشود.
 */
export function resolvePublicPageStackedValidity(
  rows: UserSubscription[] | null | undefined,
  anchor: Pick<UserSubscription, 'id' | 'startDate' | 'endDate'>,
  now: Date = new Date(),
): PublicPageStackedValidity {
  let cursorEnd = toDateSafe(anchor.endDate).getTime();
  let terms = 1;

  // اگر دورهٔ «جاری» خودش بسته شده باشد، اعتبار جمع‌شده معنا ندارد.
  if (cursorEnd <= now.getTime()) {
    return { endDate: new Date(cursorEnd), terms: 1 };
  }

  const candidates = (rows ?? []).filter(
    row =>
      row &&
      row.id != null &&
      String(row.id) !== String(anchor.id) &&
      row.status === UserSubscriptionStatus.ACTIVE,
  );

  const used = new Set<string>([String(anchor.id)]);

  // زنجیره محدود به تعداد ردیف‌هاست؛ حلقهٔ بی‌نهایت ممکن نیست.
  for (let step = 0; step <= candidates.length; step += 1) {
    let next: UserSubscription | null = null;
    let nextEnd = -Infinity;

    for (const row of candidates) {
      const id = String(row.id);
      if (used.has(id)) continue;

      const rowStart = toDateSafe(row.startDate).getTime();
      const rowEnd = toDateSafe(row.endDate).getTime();

      // ردیف باید دقیقاً از پایان دورهٔ فعلی شروع شود (تمدید پشت سرِ دوره)
      if (Math.abs(rowStart - cursorEnd) > CONTIGUITY_TOLERANCE_MS) continue;
      if (rowEnd <= cursorEnd) continue;

      if (!next || rowEnd > nextEnd) {
        next = row;
        nextEnd = rowEnd;
      }
    }

    if (!next) break;

    used.add(String(next.id));
    cursorEnd = nextEnd;
    terms += 1;
  }

  return { endDate: new Date(cursorEnd), terms };
}

/**
 * خلاصهٔ «مهم‌ترین» اشتراک پروفایل اختصاصی یک کاربر از بین همهٔ رکوردهایش.
 *
 * ترجیح: اشتراک فعالِ در بازه؛ در غیر این صورت آخرین رکورد بر اساس endDate
 * (نمایش «منقضی‌شده» همراه با تاریخ پایان). اگر هیچ رکوردی نباشد → null.
 */
export function summarizePublicPageSubscriptions(
  rows: UserSubscription[] | null | undefined,
  now: Date = new Date(),
): PublicPageSubscriptionSummary | null {
  const valid = (rows ?? []).filter(row => row && row.id != null);
  if (valid.length === 0) return null;

  const active = valid.filter(row =>
    isPublicPageSubscriptionInWindow(row, now),
  );
  const chosen = (active.length > 0 ? active : valid)
    .slice()
    .sort(
      (a, b) =>
        toDateSafe(b.endDate).getTime() - toDateSafe(a.endDate).getTime(),
    )[0];

  const start = toDateSafe(chosen.startDate);
  const end = toDateSafe(chosen.endDate);
  const display: PublicPageSubscriptionDisplayStatus =
    active.length > 0 && isPublicPageSubscriptionInWindow(chosen, now)
      ? 'active'
      : chosen.status === UserSubscriptionStatus.ACTIVE && start > now
        ? 'scheduled'
        : 'expired';

  /*
   * اعتبار «مجموع» فقط برای اشتراک در حال اجرا معنا دارد: وقتی دورهٔ جاری
   * تمام شده، اعداد جمع‌شده نباید به کاربر وعدهٔ دسترسی بدهند. برای همین
   * `stackedEndDate` بیرون از حالت فعال و «تمدید صف‌شده» خالی می‌ماند.
   */
  const stackedValidity =
    display === 'expired'
      ? null
      : resolvePublicPageStackedValidity(valid, chosen, now);

  return {
    id: String(chosen.id),
    planId: String(chosen.subscriptionPlanId),
    planKey: chosen.subscriptionPlan?.planKey ?? null,
    planName: chosen.subscriptionPlan?.name ?? '',
    // Decimal columns may be returned by MySQL as strings; identify the trial
    // by its stable plan key, not by strict numeric equality.
    isFreeTrial:
      chosen.subscriptionPlan?.planKey === PUBLIC_PAGE_TRIAL_PLAN_KEY,
    price: Number(chosen.price ?? 0),
    startDate: start.toISOString(),
    endDate: end.toISOString(),
    status: String(chosen.status),
    display,
    ...(stackedValidity
      ? {
          stackedEndDate: stackedValidity.endDate.toISOString(),
          stackedTerms: stackedValidity.terms,
        }
      : {}),
  };
}

/** گروه‌بندی رکوردها بر اساس userId و خلاصهٔ هر کاربر. */
export function summarizePublicPageSubscriptionsByUser(
  rows: UserSubscription[] | null | undefined,
  now: Date = new Date(),
): Map<number, PublicPageSubscriptionSummary> {
  const byUser = new Map<number, UserSubscription[]>();
  for (const row of rows ?? []) {
    const userId = Number(row.userId);
    if (!Number.isInteger(userId) || userId < 1) continue;
    const list = byUser.get(userId) ?? [];
    list.push(row);
    byUser.set(userId, list);
  }

  const result = new Map<number, PublicPageSubscriptionSummary>();
  for (const [userId, list] of byUser) {
    const summary = summarizePublicPageSubscriptions(list, now);
    if (summary) result.set(userId, summary);
  }
  return result;
}
