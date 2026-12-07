import { BadRequestException } from '@nestjs/common';

import {
  allowedPlanTypesFor,
  assertDiscountPlansValid,
  DISCOUNT_PLAN_NOT_FOUND_MESSAGE,
  DISCOUNT_PLAN_TYPE_MISMATCH_MESSAGE,
  isPlanAllowedByDiscount,
  normalizeApplicablePlanIds,
  planMismatchMessage,
} from './discount-plan-scope.util';

/**
 * تست‌های خالص «محدودکردن کد تخفیف به پلن مشخص».
 *
 * چرا این‌ها؟ هر سه باگِ احتمالی همین‌جا **بی‌صدا** هستند:
 *  • کد برای پلن پیامکی ولی کاربرد «صفحهٔ اختصاصی» → کدی که هرگز کار نمی‌کند.
 *  • شناسهٔ پلن ناموجود → کدی که همیشه «معتبر نیست» می‌دهد.
 *  • آرایهٔ خالی به‌اشتباه «هیچ پلن» تفسیر شود → کدی که روی هیچ چیزی کار نمی‌کند.
 */

const plan = (
  overrides: Partial<{
    id: string;
    planType: string;
    isActive: boolean;
    name: string;
  }> = {},
) => ({
  id: 'plan-1',
  planType: 'sms',
  isActive: true,
  name: 'پلن آغاز',
  ...overrides,
});

describe('normalizeApplicablePlanIds', () => {
  it('null و undefined → null (همهٔ پلن‌ها)', () => {
    expect(normalizeApplicablePlanIds(null)).toBeNull();
    expect(normalizeApplicablePlanIds(undefined)).toBeNull();
  });

  it('آرایهٔ خالی → null، نه آرایهٔ خالی', () => {
    // ⚠️ اگر [] برگردد، ستون دیتابیس دو مقدار متفاوت برای «همه» دارد و
    // مقایسه‌ها در جای دیگر دو مسیر می‌شوند.
    expect(normalizeApplicablePlanIds([])).toBeNull();
  });

  it('تکراری‌ها را حذف و ترتیب را حفظ می‌کند', () => {
    expect(normalizeApplicablePlanIds(['b', 'a', 'b'])).toEqual(['b', 'a']);
  });

  it('فهرست معتبر را دست‌نخورده برمی‌گرداند', () => {
    expect(normalizeApplicablePlanIds(['a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('allowedPlanTypesFor', () => {
  it('اشتراک پیامکی فقط پلن sms', () => {
    expect(allowedPlanTypesFor('SUBSCRIPTION')).toEqual(['sms']);
  });

  it('صفحهٔ اختصاصی فقط پلن public_page', () => {
    expect(allowedPlanTypesFor('PUBLIC_PAGE')).toEqual(['public_page']);
  });

  it('BOTH هر دو نوع را می‌پذیرد', () => {
    expect(allowedPlanTypesFor('BOTH')).toEqual(['sms', 'public_page']);
  });
});

describe('assertDiscountPlansValid', () => {
  it('null را بی‌کوئری و بی‌خطا برمی‌گرداند', () => {
    expect(assertDiscountPlansValid(null, [], 'SUBSCRIPTION')).toBeNull();
  });

  it('پلن پیامکی برای کاربرد اشتراک را می‌پذیرد', () => {
    const id = 'plan-1';
    expect(
      assertDiscountPlansValid([id], [plan({ id })], 'SUBSCRIPTION'),
    ).toEqual([id]);
  });

  it('پلن پیامکی را برای کاربرد «صفحهٔ اختصاصی» رد می‌کند', () => {
    expect(() =>
      assertDiscountPlansValid(
        ['plan-1'],
        [plan({ planType: 'sms' })],
        'PUBLIC_PAGE',
      ),
    ).toThrow(BadRequestException);
    expect(() =>
      assertDiscountPlansValid(
        ['plan-1'],
        [plan({ planType: 'sms' })],
        'PUBLIC_PAGE',
      ),
    ).toThrow(DISCOUNT_PLAN_TYPE_MISMATCH_MESSAGE);
  });

  it('پلن صفحهٔ اختصاصی را برای کاربرد «اشتراک پیامکی» رد می‌کند', () => {
    expect(() =>
      assertDiscountPlansValid(
        ['plan-1'],
        [plan({ planType: 'public_page' })],
        'SUBSCRIPTION',
      ),
    ).toThrow(DISCOUNT_PLAN_TYPE_MISMATCH_MESSAGE);
  });

  it('کاربرد BOTH هر دو نوع را قبول می‌کند', () => {
    expect(
      assertDiscountPlansValid(
        ['a', 'b'],
        [
          plan({ id: 'a', planType: 'sms' }),
          plan({ id: 'b', planType: 'public_page' }),
        ],
        'BOTH',
      ),
    ).toEqual(['a', 'b']);
  });

  it('شناسهٔ ناموجود → خطای «پیدا نشد»', () => {
    expect(() =>
      assertDiscountPlansValid(['missing'], [plan()], 'SUBSCRIPTION'),
    ).toThrow(DISCOUNT_PLAN_NOT_FOUND_MESSAGE);
  });

  it('پلن غیرفعال رد می‌شود و نامش در پیام می‌آید', () => {
    expect(() =>
      assertDiscountPlansValid(
        ['plan-1'],
        [plan({ isActive: false, name: 'پلن پایه' })],
        'SUBSCRIPTION',
      ),
    ).toThrow(/پلن پایه/);
  });

  it('اگر فقط یکی از چند پلن نامعتبر باشد، کل درخواست رد می‌شود', () => {
    // نصفه اعتبارسنجی‌کردن یعنی ادمین فکر می‌کند سه پلن محدود شده، در
    // حالی که فقط دو تا ذخیره شده — و هیچ خطایی هم ندیده.
    expect(() =>
      assertDiscountPlansValid(
        ['a', 'b'],
        [plan({ id: 'a' }), plan({ id: 'b', planType: 'public_page' })],
        'SUBSCRIPTION',
      ),
    ).toThrow(BadRequestException);
  });
});

describe('isPlanAllowedByDiscount', () => {
  it('null یعنی همهٔ پلن‌ها مجازند (کدهای قدیمی)', () => {
    expect(isPlanAllowedByDiscount(null, 'any')).toBe(true);
    expect(isPlanAllowedByDiscount(undefined, 'any')).toBe(true);
  });

  it('آرایهٔ خالی هم یعنی همهٔ پلن‌ها', () => {
    // محافظ برای ردیف‌هایی که به هر دلیلی [] ذخیره شده‌اند.
    expect(isPlanAllowedByDiscount([], 'any')).toBe(true);
  });

  it('پلن داخل فهرست مجاز است', () => {
    expect(isPlanAllowedByDiscount(['a', 'b'], 'b')).toBe(true);
  });

  it('پلن خارج فهرست مجاز نیست — همان چیزی که کاربر باید خطا بگیرد', () => {
    expect(isPlanAllowedByDiscount(['a'], 'b')).toBe(false);
  });
});

describe('planMismatchMessage', () => {
  it('با نام پلن، پیام مشخص می‌دهد', () => {
    expect(planMismatchMessage('پلن آغاز')).toBe(
      'این کد تخفیف مخصوص پلن «پلن آغاز» است و برای پلن انتخاب‌شده معتبر نیست',
    );
  });

  it('بدون نام، پیام کلی می‌دهد (نه «null»)', () => {
    const message = planMismatchMessage(null);
    expect(message).toBe('این کد تخفیف برای پلن انتخاب‌شده معتبر نیست');
    expect(message).not.toContain('null');
  });
});
