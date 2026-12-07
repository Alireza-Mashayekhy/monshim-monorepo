import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  getPaymentDestination,
  getPaymentPurposeLabel,
  isPaymentPurpose,
  resolvePaymentPurpose,
  resolvePurposeFromPath,
} from './payment-result';

/**
 * تست‌های دکمهٔ «نتیجهٔ پرداخت».
 *
 * رگرسیون واقعی: پس از خرید/تمدید «صفحهٔ اختصاصی»، دکمهٔ پرداخت موفق باید
 * کاربر را به `/dashboard/public-page` ببرد، نه به پروفایل یا صفحهٔ اصلی.
 */
test('خرید «صفحهٔ اختصاصی» بعد از پرداخت موفق به داشبورد صفحهٔ اختصاصی می‌رود', () => {
  const destination = getPaymentDestination('PUBLIC_PAGE');

  assert.equal(destination.href, '/dashboard/public-page');
  assert.match(destination.label, /صفحهٔ اختصاصی/);
});

test('سایر انواع پرداخت هم به صفحهٔ خودشان می‌روند', () => {
  assert.equal(getPaymentDestination('SUBSCRIPTION').href, '/dashboard/subscription');
  assert.equal(getPaymentDestination('BOOKING').href, '/panel/appointments');
  assert.equal(getPaymentDestination('WALLET').href, '/dashboard/financial');
});

test('بدون نوع پرداخت، مقصد پیش‌فرض صفحهٔ اصلی است (نه پروفایل)', () => {
  assert.equal(getPaymentDestination(null).href, '/panel/home');
  assert.equal(getPaymentDestination(undefined).href, '/panel/home');
  assert.equal(getPaymentDestination('nonsense' as never).href, '/panel/home');
});

test('`purpose` معتبر پذیرفته و به نوع پرداخت تبدیل می‌شود', () => {
  assert.equal(resolvePaymentPurpose('PUBLIC_PAGE'), 'PUBLIC_PAGE');
  assert.equal(resolvePaymentPurpose('WALLET'), 'WALLET');
  assert.equal(isPaymentPurpose('PUBLIC_PAGE'), true);
  assert.equal(isPaymentPurpose('PUBLIC-PAGE'), false);
  assert.equal(isPaymentPurpose(''), false);
});

test('page صورت‌حساب بیعانه بدون `purpose` هم به‌عنوان BOOKING شناخته می‌شود', () => {
  assert.equal(resolvePurposeFromPath('/deposit/abc123'), 'BOOKING');
  assert.equal(resolvePurposeFromPath('/deposit/abc123?payment=success'), 'BOOKING');
  assert.equal(resolvePurposeFromPath('/deposit'), 'BOOKING');
  assert.equal(resolvePurposeFromPath('/panel/payment/callback'), null);
  assert.equal(resolvePurposeFromPath(null), null);

  assert.equal(resolvePaymentPurpose(null, '/deposit/abc123'), 'BOOKING');
  // query معتبر بر حدس مسیر اولویت دارد.
  assert.equal(
    resolvePaymentPurpose('PUBLIC_PAGE', '/deposit/abc123'),
    'PUBLIC_PAGE',
  );
});

test('`purpose` نامعتبر باعث fallback به حدس مسیر می‌شود، نه به مقصد اشتباه', () => {
  assert.equal(
    resolvePaymentPurpose('public_page' as never, '/deposit/x'),
    'BOOKING',
  );
  assert.equal(resolvePaymentPurpose('', '/panel/payment/callback'), null);
});

test('برچسب رسید برای هر نوع پرداخت درست است', () => {
  assert.match(getPaymentPurposeLabel('PUBLIC_PAGE'), /صفحهٔ اختصاصی/);
  assert.match(getPaymentPurposeLabel('SUBSCRIPTION'), /اشتراک/);
  assert.match(getPaymentPurposeLabel('BOOKING'), /نوبت/);
  assert.match(getPaymentPurposeLabel('WALLET'), /کیف پول/);
  assert.equal(getPaymentPurposeLabel(null), 'پرداخت اینترنتی منشیم');
});
