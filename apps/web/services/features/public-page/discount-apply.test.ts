import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { splitDiscountQuotes } from './discount-apply.ts';

/**
 * قرارداد «کد تخفیف مخصوص چند پلن» در سمت کلاینت.
 *
 * چرا این تست جدا: قبل از این تغییر، `DiscountCodeBox` با `Promise.all`
 * کار می‌کرد — اگر استعلام **یک** پلن رد می‌شد، کل کد بی‌اثر می‌شد. با
 * آمدن کدهای «فقط مخصوص پلن آغاز»، رد شدن پلن‌های دیگر حالت *عادی* است؛
 * اگر منطق جدید اشتباه باشد، کاربری که کد مخصوص پلنش را دارد هم تخفیف
 * نمی‌گیرد — شکستی که به‌سختی باگ گزارش می‌شود.
 */

const quote = (planId: string, percentOff = 20) => ({
  data: {
    discountId: 'disc-1',
    code: 'SUMMER59',
    percentOff,
    applicableTo: 'SUBSCRIPTION' as const,
    planId,
    target: 'SUBSCRIPTION' as const,
    originalAmount: 59000,
    discountAmount: 11800,
    amount: 47200,
  },
});

describe('splitDiscountQuotes', () => {
  const plans = [{ id: 'starter' }, { id: 'basic' }, { id: 'growth' }];

  it('حالت عادی: همهٔ پلن‌ها مجازند', () => {
    const result = splitDiscountQuotes(
      [
        { status: 'fulfilled', value: quote('starter') },
        { status: 'fulfilled', value: quote('basic') },
        { status: 'fulfilled', value: quote('growth') },
      ],
      plans,
    );

    assert.equal(result.allowedPlanIds.length, 3);
    assert.equal(result.partial, false);
    assert.equal(result.firstRejection, undefined);
  });

  it('کد مخصوص یک پلن: فقط همان مجاز است و بقیه خطا داده‌اند', () => {
    const result = splitDiscountQuotes(
      [
        { status: 'fulfilled', value: quote('starter') },
        {
          status: 'rejected',
          reason: new Error('این کد تخفیف مخصوص پلن «آغاز» است'),
        },
        {
          status: 'rejected',
          reason: new Error('این کد تخفیف مخصوص پلن «آغاز» است'),
        },
      ],
      plans,
    );

    // ⚠️ هستهٔ باگ: این باید ۱ باشد، نه ۰
    assert.deepEqual(result.allowedPlanIds, ['starter']);
    assert.equal(result.partial, true);
    assert.equal(result.quotes.starter.percentOff, 20);
    // ردیف‌های نامجاز نباید در نقشه باشند
    assert.equal(result.quotes.basic, undefined);
  });

  it('هیچ پلنی مجاز نیست: allowedPlanIds خالی و اولین خطا برگردانده می‌شود', () => {
    const reason = new Error('مهلت استفاده به پایان رسیده');
    const result = splitDiscountQuotes(
      [
        { status: 'rejected', reason },
        { status: 'rejected', reason },
      ],
      [{ id: 'starter' }, { id: 'basic' }],
    );

    assert.equal(result.allowedPlanIds.length, 0);
    // پیام باید از سرور بیاید، نه یک متن عمومی
    assert.equal(result.firstRejection, reason);
  });

  it('هر نتیجه به پلنِ هم‌اندیس خودش نسبت داده می‌شود', () => {
    /*
     * این symmetry مهم است: استعلام‌ها با `plans.map` ساخته می‌شوند، پس
     * نتیجهٔ i همیشه مال plans[i] است. اگر پیاده‌سازی شناسهٔ داخل quote
     * را مبنا بگیرد (که هست، ولی ممکن است روزی عوض شود)، پلن «اشتباه»
     * تخفیف می‌گرفت. اینجا plans[0]=growth رد شده و plans[1]=basic
     * موفق — انتظار: فقط basic.
     */
    const result = splitDiscountQuotes(
      [
        { status: 'rejected', reason: new Error('x') },
        { status: 'fulfilled', value: quote('basic') },
      ],
      [{ id: 'growth' }, { id: 'basic' }],
    );

    assert.deepEqual(result.allowedPlanIds, ['basic']);
    assert.equal(result.quotes.basic?.planId, 'basic');
    assert.equal(result.quotes.growth, undefined);
  });

  it('نتیجه‌هایی که تعدادشان با پلن‌ها نمی‌خواند، بی‌خطر مدیریت می‌شوند', () => {
    // محافظ: اگر روزی plans اضافه شود و settled کمتر بماند، نباید
    // `undefined.data` بخورد.
    const result = splitDiscountQuotes(
      [{ status: 'fulfilled', value: quote('starter') }],
      plans,
    );
    assert.deepEqual(result.allowedPlanIds, ['starter']);
    assert.equal(result.partial, true);
  });
});
