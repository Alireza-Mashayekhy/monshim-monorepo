import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BARBER_CANCELLATION_DEBIT_PREFIX,
  formatTransactionReason,
  isBarberCancellationDebit,
} from './transaction-reason.ts';

/**
 * قرارداد ردیف «کسر بابت لغو رزرو» در لیست تراکنش آرایشگر:
 * تشخیص درستِ تراکنش لغو (برای نمایش قرمز + توضیح «از حساب شما کم شده»)
 * و پاک‌سازی شرح برای نمایش بدون شناسه‌های سیستمی.
 */

describe('تشخیص کسر بابت لغو رزرو', () => {
  it('شرحِ شروع‌شده با پیشوند لغو رزرو تشخیص داده می‌شود', () => {
    assert.equal(
      isBarberCancellationDebit({
        description: `${BARBER_CANCELLATION_DEBIT_PREFIX} bk-42`,
      }),
      true,
    );
  });

  it('تراکنش‌های دیگر (درآمد، بازپرداخت مشتری، برداشت) لغو حساب نمی‌شوند', () => {
    assert.equal(
      isBarberCancellationDebit({
        description: 'درآمد رزرو نوبت BOOK-1 - منشیم',
      }),
      false,
    );
    assert.equal(
      isBarberCancellationDebit({
        description: 'بازپرداخت مشتری - در انتظار واریز دستی | رزرو bk-1',
      }),
      false,
    );
    assert.equal(
      isBarberCancellationDebit({ description: 'برداشت به کارت ملت - 1234' }),
      false,
    );
    assert.equal(isBarberCancellationDebit({ description: '' }), false);
    assert.equal(
      isBarberCancellationDebit({ description: undefined as never }),
      false,
    );
  });
});

describe('نمایش شرح تراکنش', () => {
  it('شرح لغو رزرو به «کسر بابت لغو رزرو» تبدیل می‌شود', () => {
    assert.equal(
      formatTransactionReason({
        type: 'WITHDRAWAL',
        description: `${BARBER_CANCELLATION_DEBIT_PREFIX} bk-42`,
      }),
      'کسر بابت لغو رزرو',
    );
  });

  it('شناسه‌ها و کد پیگیری از شرح پاک می‌شوند', () => {
    const reason = formatTransactionReason({
      type: 'WITHDRAWAL',
      description:
        'برداشت به کارت ملت 6104337700001111 | شناسه پیگیری 123456',
    });
    assert.equal(reason, 'برداشت به کارت ملت 6104337700001111');
    assert.ok(!reason.includes('پیگیری'));
  });

  it('بدون شرح، از نوع تراکنش fallback می‌گیرد', () => {
    assert.equal(
      formatTransactionReason({ type: 'INCOME', description: '' }),
      'درآمد رزرو نوبت',
    );
  });
});
