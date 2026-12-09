import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { isoToJalali, jalaliToIso } from '@/lib/date-utils.ts';

/**
 * قرارداد «تاریخ تولد مشتری باشگاه» بین فرم آرایشگر و سرور.
 *
 * چرا تست دارد؟ تب «پیامک تولد» فقط با همین تبدیل کار می‌کند. اگر تبدیل
 * دوطرفه دقیق نباشد، مشتری یک روز (یا یک سال) اشتباه پیامک می‌گیرد —
 * خطایی که تا شکایت مشتری دیده نمی‌شود. ضمناً API تاریخ را میلادی
 * (`YYYY-MM-DD`) می‌خواهد ولی فرم به کاربر شمسی نشان می‌دهد.
 */
describe('تبدیل تاریخ تولد: میلادی ↔ شمسی', () => {
  it('تاریخ میلادی سرور را به شمسی برای فرم تبدیل می‌کند', () => {
    assert.equal(isoToJalali('1990-03-21'), '1369/01/01');
    assert.equal(isoToJalali('1991-04-22'), '1370/02/02');
  });

  it('تاریخ شمسی فرم را به همان میلادی برمی‌گرداند (رفت و برگشت)', () => {
    for (const iso of ['1990-03-21', '2001-12-31', '1959-06-15']) {
      const jalali = isoToJalali(iso);
      assert.notEqual(jalali, '', `تبدیل ${iso} ناموفق بود`);
      assert.equal(jalaliToIso(jalali), iso);
    }
  });

  it('مقدار خالی یعنی «تاریخ ثبت نشده» و به null تبدیل می‌شود', () => {
    // فرم: کاربر تاریخ را پاک می‌کند → API باید null بگیرد (='پاک کن')
    assert.equal(isoToJalali(null), '');
    assert.equal(isoToJalali(undefined), '');
    assert.equal(jalaliToIso(''), null);
    assert.equal(jalaliToIso(null), null);
  });

  it('تاریخ نامعتبر در فرم به null تبدیل می‌شود، نه رشتهٔ خراب', () => {
    // اگر اینجا رشتهٔ نامعتبر به API می‌رفت، API با ۴۰۰ رد می‌کرد و
    // کاربر پیام «تاریخ تولد معتبر نیست» را بدون فهمیدن دلیل می‌دید.
    assert.equal(jalaliToIso('abc'), null);
    assert.equal(jalaliToIso('1400/'), null);
  });
});
