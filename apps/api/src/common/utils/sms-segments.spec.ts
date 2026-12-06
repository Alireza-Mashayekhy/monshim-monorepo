import { countSmsSegments } from './sms-segments';

/**
 * قواعد شمارش پیامک مطابق حساب SMS.ir:
 * GSM-7: ۱۶۰ تک‌بخش / ۱۵۳ هر بخش (کاراکترهای extension دوتایی)؛
 * UCS-2 (متن فارسی یا هر کاراکتر خارج از GSM-7): ۷۰ تک‌بخش / ۶۷ هر بخش
 * با شمارش واحد UTF-16 (ایموجی دو واحد).
 */
describe('countSmsSegments', () => {
  it('متن خالی یا فقط فاصله صفر پیامک است', () => {
    expect(countSmsSegments('')).toBe(0);
    expect(countSmsSegments('   \n ')).toBe(0);
  });

  it('متن کوتاه فارسی یک پیامک است و trim می‌شود', () => {
    expect(countSmsSegments('سلام')).toBe(1);
    expect(countSmsSegments('  سلام  ')).toBe(1);
  });

  it('لاتین با GSM-7: ۱۶۰ تک‌بخش و بعد از آن ۱۵۳ برای هر بخش', () => {
    expect(countSmsSegments('a'.repeat(160))).toBe(1);
    expect(countSmsSegments('a'.repeat(161))).toBe(2);
    expect(countSmsSegments('a'.repeat(153 * 2))).toBe(2);
    expect(countSmsSegments('a'.repeat(153 * 2 + 1))).toBe(3);
  });

  it('فارسی با UCS-2: ۷۰ تک‌بخش و بعد از آن ۶۷ برای هر بخش', () => {
    expect(countSmsSegments('ا'.repeat(70))).toBe(1);
    expect(countSmsSegments('ا'.repeat(71))).toBe(2);
    expect(countSmsSegments('ا'.repeat(67 * 2))).toBe(2);
    expect(countSmsSegments('ا'.repeat(67 * 2 + 1))).toBe(3);
  });

  it('وجود حتی یک کاراکتر فارسی کل متن را UCS-2 می‌کند', () => {
    // «hello» لاتین بود ولی «سلام» دارد → قاعدهٔ ۷۰/۶۷
    expect(countSmsSegments('hello سلام')).toBe(1);
    expect(countSmsSegments(`hello ${'س'.repeat(70)}`)).toBe(2);
  });

  it('ایموجی در UCS-2 دو واحد UTF-16 حساب می‌شود', () => {
    expect(countSmsSegments('🙂')).toBe(1); // ۲ واحد ≤ ۷۰
    expect(countSmsSegments('🙂'.repeat(35))).toBe(1); // دقیقاً ۷۰ واحد
    expect(countSmsSegments('🙂'.repeat(36))).toBe(2); // ۷۲ واحد > ۷۰
  });

  it('کاراکترهای extension در GSM-7 دو واحدی‌اند', () => {
    // هر «[» دو واحد: ۸۰ تا = ۱۶۰ واحد → یک پیامک
    expect(countSmsSegments('['.repeat(80))).toBe(1);
    // ۸۱ تا = ۱۶۲ واحد → ceil(162/153) = ۲
    expect(countSmsSegments('['.repeat(81))).toBe(2);
  });
});
