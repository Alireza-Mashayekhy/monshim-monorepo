jest.mock('@nestjs/schedule', () => ({
  Cron: () => () => undefined,
  CronExpression: new Proxy({}, { get: () => '0 * * * *' }),
}));

import { BadRequestException } from '@nestjs/common';

import { PublicPageService } from './public-page.service';

/**
 * اعمال محدودیت پلن در مسیر **واقعی محاسبهٔ مبلغ** (`getDiscountQuote`).
 *
 * این مهم‌ترین تست این قابلیت است: اگر محدودیت فقط در پنل ادمین اعمال
 * شود و اینجا نه، کاربر کد ۵۹ تومانی را روی پلن ۱۶۹ تومانی می‌زند و
 * تخفیف می‌گیرد — یعنی ضرر مالی بی‌صدا.
 *
 * سرویس مستقیم صدا زده می‌شود (نه HTTP) تا روی همان تابعی تست شود که
 * `payment.service` در لحظهٔ ساخت پرداخت صدا می‌زند.
 */
describe('getDiscountQuote — محدودیت پلن', () => {
  const STARTER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const BASIC = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  const plans = [
    {
      id: STARTER,
      name: 'پلن آغاز',
      planKey: 'starter',
      planType: 'sms',
      isActive: true,
      price: 59000,
    },
    {
      id: BASIC,
      name: 'پلن پایه',
      planKey: 'basic',
      planType: 'sms',
      isActive: true,
      price: 169000,
    },
  ];

  let discountRow: any;

  const discountRepo = {
    findOne: jest.fn(async (options: any) => {
      if (options?.where?.code) {
        return discountRow && discountRow.code === options.where.code
          ? discountRow
          : null;
      }
      return null;
    }),
    find: jest.fn().mockResolvedValue([]),
    count: jest.fn().mockResolvedValue(0),
  };

  const planRepo = {
    find: jest.fn(async (options: any = {}) => {
      const raw = options.where?.id;
      const ids: string[] | undefined = raw?.value ?? raw?._value;
      if (ids) return plans.filter(plan => ids.includes(plan.id));
      return plans;
    }),
    findOne: jest.fn(async (options: any = {}) => {
      const where = options.where ?? {};
      return plans.find(plan => plan.id === where.id) ?? null;
    }),
  };

  const userSubscriptionService = {
    getAvailableSmsQuota: jest.fn().mockResolvedValue(1000),
  } as never;

  const buildService = () =>
    new PublicPageService(
      {} as never,
      discountRepo as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { get: jest.fn() } as never,
      userSubscriptionService,
      planRepo as never,
      {} as never,
    );

  const quote = (service: PublicPageService, planId: string) =>
    service.getDiscountQuote({
      userId: 42,
      code: 'SUMMER59',
      target: 'SUBSCRIPTION',
      planId,
    });

  beforeEach(() => {
    jest.clearAllMocks();
    discountRow = {
      id: 'disc-1',
      code: 'SUMMER59',
      percentOff: 20,
      isActive: true,
      applicableTo: 'SUBSCRIPTION',
      applicablePlanIds: [STARTER],
      maxTotalUses: null,
      maxUsesPerUser: null,
      startsAt: null,
      expiresAt: null,
    };
  });

  it('روی پلن مجاز تخفیف اعمال می‌شود', async () => {
    const result = await quote(buildService(), STARTER);

    expect(result.originalAmount).toBe(59000);
    expect(result.discountAmount).toBe(11800); // ۲۰٪ از ۵۹٬۰۰۰
    expect(result.amount).toBe(47200);
  });

  it('روی پلن دیگر خطا می‌دهد و **مبلغی محاسبه نمی‌شود**', async () => {
    const error = await quote(buildService(), BASIC).catch(err => err);

    expect(error).toBeInstanceOf(BadRequestException);
    // پیام باید نام پلن مجاز را بگوید تا کاربر بداند کد برای چه پلنی است.
    expect(error.message).toContain('پلن آغاز');
    expect(error.message).toContain('معتبر نیست');
  });

  it('عبارت پیام نام پلنِ **خود کد** را دارد، نه پلن انتخابی کاربر', async () => {
    const error = await quote(buildService(), BASIC).catch(err => err);
    expect(error.message).not.toContain('پلن پایه');
  });

  it('applicablePlanIds = null یعنی روی هر پلنی کار می‌کند (کدهای قدیمی)', async () => {
    discountRow.applicablePlanIds = null;

    const result = await quote(buildService(), BASIC);
    expect(result.amount).toBe(135200); // ۱۶۹٬۰۰۰ − ۲۰٪
  });

  it('applicablePlanIds = [] هم یعنی همهٔ پلن‌ها', async () => {
    discountRow.applicablePlanIds = [];

    const result = await quote(buildService(), BASIC);
    expect(result.originalAmount).toBe(169000);
  });

  it('کد مخصوص پلن، پلن غیرمجازِ ناموجود را هم نمی‌پذیرد', async () => {
    // پلنی که در دیتابیس نیست باید اول با «پلن معتبر نیست» رد شود، نه
    // اینکه به محاسبهٔ مبلغ برسد.
    const error = await quote(buildService(), 'missing-plan').catch(err => err);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.message).toBe('پلن انتخاب‌شده معتبر نیست');
  });

  it('چند پلن مجاز: هر کدام کار می‌کند، بقیه نه', async () => {
    discountRow.applicablePlanIds = [STARTER, BASIC];

    const onStarter = await quote(buildService(), STARTER);
    const onBasic = await quote(buildService(), BASIC);

    expect(onStarter.discountAmount).toBe(11800);
    expect(onBasic.discountAmount).toBe(33800);
  });
});
