import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ANONYMOUS_REVIEW_AUTHOR,
  isPlaceholderName,
  resolveReviewAuthorName,
  reviewAuthorInitial,
} from './review-author';

describe('resolveReviewAuthorName — نام واقعی نویسندهٔ نظر', () => {
  it('نام واقعیِ ثبت‌نام را همان‌طور که هست برمی‌گرداند', () => {
    assert.equal(resolveReviewAuthorName('سارا کریمی'), 'سارا کریمی');
  });

  /*
   * این تست جوهرهٔ خواستهٔ کاربر است: جای «کاربر منشیم» باید نام واقعی
   * بیاید. اگر روزی کسی برچسبِ پیش‌فرض را عوض کند، این تست می‌شکند.
   */
  it('دیگر «کاربر منشیم» برنمی‌گرداند', () => {
    assert.notEqual(resolveReviewAuthorName('علی رضایی'), 'کاربر منشیم');
    assert.notEqual(ANONYMOUS_REVIEW_AUTHOR, 'کاربر منشیم');
  });

  it('فاصلهٔ ابتدا و انتها را حذف می‌کند', () => {
    assert.equal(resolveReviewAuthorName('  مریم احمدی  '), 'مریم احمدی');
  });

  it('برای نام خالی/undefined/null برچسب پیش‌فرض می‌دهد', () => {
    for (const empty of ['', '   ', null, undefined]) {
      assert.equal(resolveReviewAuthorName(empty), ANONYMOUS_REVIEW_AUTHOR);
    }
  });

  it('فاصله‌های چندگانهٔ داخلی را حفظ می‌کند (نام درهم نمی‌شود)', () => {
    assert.equal(resolveReviewAuthorName('علی  رضایی'), 'علی  رضایی');
  });

  it('نام‌های بلند یا با نویسه‌های خاص را دست‌کاری نمی‌کند', () => {
    const name = 'زهرا محمدی‌نژاد';
    assert.equal(resolveReviewAuthorName(name), name);
  });
});

describe('isPlaceholderName — تفکیک نام واقعی از جانشین', () => {
  it('«مشتری» جانشین است (نه نام واقعی)', () => {
    assert.equal(isPlaceholderName('مشتری'), true);
  });

  it('«کاربر ۱۲» و «کاربر #۱۲» جانشین‌اند', () => {
    assert.equal(isPlaceholderName('کاربر 12'), true);
    assert.equal(isPlaceholderName('کاربر #12'), true);
    assert.equal(isPlaceholderName('کاربر ۱۲'), true);
  });

  /*
   * نکتهٔ مهم: نام واقعی‌ای که فقط با «کاربر» شروع می‌شود نباید قربانی شود.
   * نسخهٔ اول با `startsWith('کاربر')` می‌نوشتم و نام‌هایی مثل «کاربری»
   * یا «کاربرزاده» را هم جانشین می‌دید — یعنی نام واقعی کاربر حذف می‌شد.
   */
  it('نام خانوادگی‌ای که با «کاربر» شروع می‌شود جانشین نیست', () => {
    assert.equal(isPlaceholderName('کاربرزاده'), false);
    assert.equal(isPlaceholderName('کاربری مریم'), false);
  });

  it('نام واقعی جانشین نیست', () => {
    assert.equal(isPlaceholderName('رضا مرادی'), false);
  });
});

describe('reviewAuthorInitial — حرف اول آواتار', () => {
  it('حرف اول نام واقعی را می‌دهد', () => {
    assert.equal(reviewAuthorInitial('سارا کریمی'), 'س');
  });

  it('برای نام خالی به برچسب پیش‌فرض برمی‌گردد', () => {
    assert.equal(reviewAuthorInitial(''), 'م');
  });

  /*
   * `'😀پارسا'.charAt(0)` نصفِ surrogate pair را می‌دهد و مرورگر مربع
   * خالی نشان می‌دهد. `Array.from` بر اساس code point می‌شمارد.
   */
  it('ایموجی را نصف نمی‌کند', () => {
    assert.equal(reviewAuthorInitial('😀پارسا'), '😀');
  });
});
