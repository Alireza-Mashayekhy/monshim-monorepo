import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { pendingBadgeLabel } from './pending-badge.ts';

/**
 * بدج «نوبت در انتظار تایید».
 *
 * رگرسیون‌هایی که این تست می‌گیرد:
 *   • بدج برای صفر نمایش داده نشود (رشتهٔ خالی ⇒ کامپوننت `null` می‌دهد)،
 *   • عدد با ارقام فارسی خوانده شود،
 *   • عددهای بزرگ بدج را از آیتم منو بیرون نزنند (`+۹۹`).
 */
describe('pendingBadgeLabel', () => {
  it('صفر ⇒ بدون بدج', () => {
    assert.deepEqual(pendingBadgeLabel(0), { label: '', description: '' });
  });

  it('عددهای کوچک با ارقام فارسی', () => {
    assert.equal(pendingBadgeLabel(1).label, '۱');
    assert.equal(pendingBadgeLabel(7).label, '۷');
    assert.equal(pendingBadgeLabel(42).label, '۴۲');
    assert.equal(pendingBadgeLabel(99).label, '۹۹');
  });

  it('بیش از ۹۹ ⇒ سقف +۹۹ تا چیدمان نشکند', () => {
    assert.equal(pendingBadgeLabel(100).label, '+۹۹');
    assert.equal(pendingBadgeLabel(1234).label, '+۹۹');
    assert.match(pendingBadgeLabel(150).description, /بیش از ۹۹/);
  });

  it('متن صفحه‌خوان شامل تعداد است', () => {
    assert.match(pendingBadgeLabel(3).description, /۳ نوبت در انتظار تایید/);
  });

  it('ورودی نامعتبر/منفی هرگز بدج نمی‌سازد', () => {
    assert.equal(pendingBadgeLabel(-5).label, '');
    assert.equal(pendingBadgeLabel(Number.NaN).label, '');
    assert.equal(pendingBadgeLabel(Number.POSITIVE_INFINITY).label, '');
    // اعشار به سمت پایین بریده می‌شود (تعداد نوبت همیشه صحیح است)
    assert.equal(pendingBadgeLabel(2.9).label, '۲');
  });
});
