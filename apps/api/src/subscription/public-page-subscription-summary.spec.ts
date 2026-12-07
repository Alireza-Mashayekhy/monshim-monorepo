jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: new Proxy({}, { get: () => '0 * * * *' }),
}));

import { UserSubscriptionStatus } from './entities/user-subscription.entity';
import {
  resolvePublicPageStackedValidity,
  summarizePublicPageSubscriptions,
  summarizePublicPageSubscriptionsByUser,
} from './public-page-subscription-summary';

const NOW = new Date('2026-11-20T12:00:00.000Z');

const trialPlan = {
  id: 'plan-trial',
  planKey: 'public_page_trial',
  name: 'پروفایل اختصاصی رایگان',
  price: 0,
  planType: 'public_page',
};
const monthlyPlan = {
  id: 'plan-monthly',
  planKey: 'public_page_monthly',
  name: 'پروفایل اختصاصی ماهانه',
  price: 250_000,
  planType: 'public_page',
};

function sub(partial: Partial<any>): any {
  return {
    id: 'sub-x',
    userId: 42,
    subscriptionPlanId: 'plan-monthly',
    subscriptionPlan: monthlyPlan,
    price: 250_000,
    status: UserSubscriptionStatus.ACTIVE,
    startDate: new Date('2026-11-01T00:00:00.000Z'),
    endDate: new Date('2026-12-01T00:00:00.000Z'),
    ...partial,
  };
}

describe('خلاصهٔ اشتراک پروفایل اختصاصی (منطق مرکزی نمایش وضعیت)', () => {
  it('اشتراک فعال رایگان: display=active و isFreeTrial=true', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        sub({
          subscriptionPlanId: 'plan-trial',
          subscriptionPlan: trialPlan,
          price: 0,
        }),
      ],
      NOW,
    );

    expect(summary).toMatchObject({
      isFreeTrial: true,
      display: 'active',
      status: UserSubscriptionStatus.ACTIVE,
    });
  });

  it('اشتراک فعال پولی: display=active و isFreeTrial=false', () => {
    const summary = summarizePublicPageSubscriptions([sub({})], NOW);
    expect(summary).toMatchObject({ isFreeTrial: false, display: 'active' });
  });

  it('اشتراک منقضی‌شده: display=expired، آخرین endDate انتخاب می‌شود', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        sub({
          id: 'old',
          status: UserSubscriptionStatus.EXPIRED,
          startDate: new Date('2026-09-01T00:00:00.000Z'),
          endDate: new Date('2026-10-01T00:00:00.000Z'),
        }),
        sub({
          id: 'newer',
          status: UserSubscriptionStatus.EXPIRED,
          startDate: new Date('2026-10-01T00:00:00.000Z'),
          endDate: new Date('2026-11-01T00:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.display).toBe('expired');
    expect(summary?.id).toBe('newer');
  });

  it('چند رکورد هم‌زمان (تمدید صف‌شده): رکورد فعالِ در بازه بر رکورد آینده ترجیح دارد', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        sub({
          id: 'current',
          status: UserSubscriptionStatus.ACTIVE,
          startDate: new Date('2026-11-01T00:00:00.000Z'),
          endDate: new Date('2026-12-01T00:00:00.000Z'),
        }),
        sub({
          id: 'queued',
          status: UserSubscriptionStatus.ACTIVE,
          startDate: new Date('2026-12-01T00:00:00.000Z'),
          endDate: new Date('2027-01-01T00:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.id).toBe('current');
    expect(summary?.display).toBe('active');
  });

  it('شروعِ آیندهٔ تمدید صف‌شده بدون اشتراک فعلی: display=scheduled', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        sub({
          id: 'queued',
          status: UserSubscriptionStatus.ACTIVE,
          startDate: new Date('2026-12-01T00:00:00.000Z'),
          endDate: new Date('2027-01-01T00:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.display).toBe('scheduled');
  });

  it('endDate دقیقاً برابر اکنون است ⇒ دیگر فعال نیست (مرز بازهٔ زمانی)', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        sub({
          status: UserSubscriptionStatus.ACTIVE,
          startDate: new Date('2026-10-20T12:00:00.000Z'),
          endDate: new Date('2026-11-20T12:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.display).toBe('expired');
  });

  it('بدون هیچ رکوردی → null (نه active و نه expired)', () => {
    expect(summarizePublicPageSubscriptions([], NOW)).toBeNull();
    expect(summarizePublicPageSubscriptions(null, NOW)).toBeNull();
  });

  it('رکوردهای گروه‌بندی‌شده بر اساس کاربر درست خلاصه می‌شوند', () => {
    const result = summarizePublicPageSubscriptionsByUser(
      [
        sub({
          userId: 7,
          id: 'u7-expired',
          status: UserSubscriptionStatus.EXPIRED,
          endDate: new Date('2026-10-01T00:00:00.000Z'),
          startDate: new Date('2026-09-01T00:00:00.000Z'),
        }),
        sub({ userId: 9, id: 'u9-active' }),
        sub({
          userId: 9,
          id: 'u9-expired',
          status: UserSubscriptionStatus.EXPIRED,
          endDate: new Date('2026-10-01T00:00:00.000Z'),
          startDate: new Date('2026-09-01T00:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(result.get(7)?.display).toBe('expired');
    expect(result.get(9)?.id).toBe('u9-active');
    expect(result.get(9)?.display).toBe('active');
    expect(result.size).toBe(2);
  });
});

/**
 * «مجموع اعتبار» — همان سناریویی که کاربر گزارش کرد:
 * ۱ ماه از اشتراک مانده، پلن ۳ ماهه خریده می‌شود ⇒ تاریخ انقضا باید ۴ ماه
 * بعد باشد، نه ۱ ماه بعد.
 *
 * NOW = 2026-11-20T12:00:00Z ⇐ دورهٔ جاری [۲۰ اکتبر ← ۲۰ دسامبر] یعنی ۱ ماه
 * مانده، و تمدید سه‌ماهه [۲۰ دسامبر ← ۲۰ مارس] یعنی ۴ ماه از اکنون.
 */
describe('مجموع اعتبار زنجیرهٔ تمدید پروفایل اختصاصی', () => {
  const THREE_MONTH_PLAN = {
    id: 'plan-3m',
    planKey: 'public_page_quarterly',
    name: 'پروفایل اختصاصی سه‌ماهه',
    price: 600_000,
    planType: 'public_page',
  };

  const currentTerm = () =>
    sub({
      id: 'current',
      status: UserSubscriptionStatus.ACTIVE,
      startDate: new Date('2026-10-20T12:00:00.000Z'),
      endDate: new Date('2026-12-20T12:00:00.000Z'),
    });

  const queuedThreeMonths = () =>
    sub({
      id: 'renewal',
      subscriptionPlanId: 'plan-3m',
      subscriptionPlan: THREE_MONTH_PLAN,
      price: 600_000,
      status: UserSubscriptionStatus.ACTIVE,
      startDate: new Date('2026-12-20T12:00:00.000Z'),
      endDate: new Date('2027-03-20T12:00:00.000Z'),
    });

  it('۱ ماه مانده + ۳ ماه خرید ⇒ پایان مجموع ۴ ماه بعد است', () => {
    const summary = summarizePublicPageSubscriptions(
      [currentTerm(), queuedThreeMonths()],
      NOW,
    );

    expect(summary?.id).toBe('current');
    expect(summary?.display).toBe('active');
    expect(summary?.endDate).toBe('2026-12-20T12:00:00.000Z');
    expect(summary?.stackedEndDate).toBe('2027-03-20T12:00:00.000Z');
    expect(summary?.stackedTerms).toBe(2);
  });

  it('بدون تمدید صف‌شده: پایان مجموع همان پایان دورهٔ جاری است', () => {
    const summary = summarizePublicPageSubscriptions([currentTerm()], NOW);

    expect(summary?.stackedEndDate).toBe('2026-12-20T12:00:00.000Z');
    expect(summary?.stackedTerms).toBe(1);
  });

  it('چند تمدید پشت سر هم همه جمع می‌شوند', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        currentTerm(),
        queuedThreeMonths(),
        sub({
          id: 'third',
          subscriptionPlanId: 'plan-3m',
          subscriptionPlan: THREE_MONTH_PLAN,
          status: UserSubscriptionStatus.ACTIVE,
          startDate: new Date('2027-03-20T12:00:00.000Z'),
          endDate: new Date('2027-06-20T12:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.stackedEndDate).toBe('2027-06-20T12:00:00.000Z');
    expect(summary?.stackedTerms).toBe(3);
  });

  it('تمدیدِ با فاصلهٔ واقعی (بعد از انقضا) جمع نمی‌شود', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        currentTerm(),
        sub({
          id: 'later',
          status: UserSubscriptionStatus.ACTIVE,
          startDate: new Date('2027-01-05T12:00:00.000Z'),
          endDate: new Date('2027-04-05T12:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.stackedEndDate).toBe('2026-12-20T12:00:00.000Z');
    expect(summary?.stackedTerms).toBe(1);
  });

  it('ردیف منقضی‌شده در زنجیره شمرده نمی‌شود', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        currentTerm(),
        sub({
          id: 'stale',
          status: UserSubscriptionStatus.EXPIRED,
          startDate: new Date('2026-12-20T12:00:00.000Z'),
          endDate: new Date('2027-03-20T12:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.stackedEndDate).toBe('2026-12-20T12:00:00.000Z');
    expect(summary?.stackedTerms).toBe(1);
  });

  it('اختلاف یک‌ثانیه‌ای مرز دوره‌ها (برش datetime دیتابیس) زنجیره را قطع نمی‌کند', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        currentTerm(),
        sub({
          id: 'renewal-rounded',
          status: UserSubscriptionStatus.ACTIVE,
          startDate: new Date('2026-12-20T12:00:01.000Z'),
          endDate: new Date('2027-03-20T12:00:01.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.stackedEndDate).toBe('2027-03-20T12:00:01.000Z');
    expect(summary?.stackedTerms).toBe(2);
  });

  it('اشتراک منقضی‌شده اصلاً تاریخ پایان جمع‌شده ندارد', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        sub({
          status: UserSubscriptionStatus.EXPIRED,
          startDate: new Date('2026-08-20T12:00:00.000Z'),
          endDate: new Date('2026-09-20T12:00:00.000Z'),
        }),
        sub({
          id: 'renewal-of-expired',
          status: UserSubscriptionStatus.EXPIRED,
          startDate: new Date('2026-09-20T12:00:00.000Z'),
          endDate: new Date('2026-10-20T12:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.display).toBe('expired');
    expect(summary?.stackedEndDate).toBeUndefined();
    expect(summary?.stackedTerms).toBeUndefined();
  });

  it('تمدید صف‌شده بدون دورهٔ جاری: مجموع از همان ردیف صف‌شده حساب می‌شود', () => {
    const summary = summarizePublicPageSubscriptions(
      [
        sub({
          id: 'queued-only',
          status: UserSubscriptionStatus.ACTIVE,
          startDate: new Date('2026-12-20T12:00:00.000Z'),
          endDate: new Date('2027-03-20T12:00:00.000Z'),
        }),
      ],
      NOW,
    );

    expect(summary?.display).toBe('scheduled');
    expect(summary?.stackedEndDate).toBe('2027-03-20T12:00:00.000Z');
    expect(summary?.stackedTerms).toBe(1);
  });

  it('تابع خالص: زنجیرهٔ دو ردیفی مستقیم هم درست محاسبه می‌شود', () => {
    const result = resolvePublicPageStackedValidity(
      [currentTerm(), queuedThreeMonths()],
      currentTerm(),
      NOW,
    );

    expect(result.terms).toBe(2);
    expect(result.endDate.toISOString()).toBe('2027-03-20T12:00:00.000Z');
  });
});
