import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  countSmsSegments,
  SMS_CAMPAIGN_MAX_MESSAGE_LENGTH,
  SMS_CAMPAIGN_MAX_RECIPIENTS,
  SMS_STATUS_META,
} from './types.ts';

/**
 * قراردادهای خالص کمپین ارسال گروهی پیامک:
 * شمارش پیام دقیقاً با قاعدهٔ SMS.ir (GSM-7: ۱۶۰/۱۵۳؛ UCS-2 فارسی:
 * ۷۰/۶۷ با واحد UTF-16) و پوشش badge برای همهٔ وضعیت‌هایی که بک‌اند
 * (`club/constants.ts`) می‌فرستد.
 */

describe('شمارش پیامک', () => {
  it('متن خالی صفر پیام است', () => {
    assert.equal(countSmsSegments(''), 0);
    assert.equal(countSmsSegments('   '), 0);
  });

  it('متن کوتاه فارسی یک پیامک است و trim می‌شود', () => {
    assert.equal(countSmsSegments('سلام'), 1);
    assert.equal(countSmsSegments('  سلام  '), 1);
  });

  it('لاتین (GSM-7): ۱۶۰ تک‌بخش و بعد ۱۵۳ برای هر بخش', () => {
    assert.equal(countSmsSegments('a'.repeat(160)), 1);
    assert.equal(countSmsSegments('a'.repeat(161)), 2);
    assert.equal(countSmsSegments('a'.repeat(153 * 2)), 2);
    assert.equal(countSmsSegments('a'.repeat(153 * 2 + 1)), 3);
  });

  it('فارسی (UCS-2): ۷۰ تک‌بخش و بعد ۶۷ برای هر بخش', () => {
    assert.equal(countSmsSegments('ا'.repeat(70)), 1);
    assert.equal(countSmsSegments('ا'.repeat(71)), 2);
    assert.equal(countSmsSegments('ا'.repeat(67 * 2)), 2);
    assert.equal(countSmsSegments('ا'.repeat(67 * 2 + 1)), 3);
  });

  it('وجود حتی یک کاراکتر فارسی کل متن را UCS-2 می‌کند', () => {
    assert.equal(countSmsSegments('hello سلام'), 1);
    assert.equal(countSmsSegments(`hello ${'س'.repeat(70)}`), 2);
  });

  it('ایموجی در UCS-2 دو واحد UTF-16 حساب می‌شود', () => {
    assert.equal(countSmsSegments('🙂'), 1); // ۲ واحد ≤ ۷۰
    assert.equal(countSmsSegments('🙂'.repeat(35)), 1); // دقیقاً ۷۰ واحد
    assert.equal(countSmsSegments('🙂'.repeat(36)), 2); // ۷۲ واحد > ۷۰
  });

  it('کاراکترهای extension در GSM-7 دو واحدی‌اند', () => {
    assert.equal(countSmsSegments('['.repeat(80)), 1); // ۱۶۰ واحد
    assert.equal(countSmsSegments('['.repeat(81)), 2); // ۱۶۲ واحد
  });
});

describe('قرارداد وضعیت‌ها', () => {
  it('برای هر وضعیتِ ممکن badge تعریف شده', () => {
    for (const status of [
      'pending',
      'sending',
      'sent',
      'rejected',
      'failed',
    ] as const) {
      const meta = SMS_STATUS_META[status];
      assert.ok(meta, `missing meta for ${status}`);
      assert.ok(meta.label.length > 0);
      assert.ok(meta.badgeClass.length > 0);
    }
  });

  it('سقف‌ها با مستندات SMS.ir و DTO برابرند', () => {
    assert.equal(SMS_CAMPAIGN_MAX_RECIPIENTS, 100);
    assert.equal(SMS_CAMPAIGN_MAX_MESSAGE_LENGTH, 1000);
  });
});
