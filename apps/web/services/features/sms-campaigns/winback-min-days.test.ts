import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  describeWinbackMinDays,
  parseWinbackMinDays,
  WINBACK_MIN_DAYS_DEFAULT,
  WINBACK_MIN_DAYS_MAX,
  WINBACK_MIN_DAYS_PRESETS,
  winbackMinDaysChanged,
} from './winback-min-days.ts';

/**
 * بازهٔ «حداقل بی‌خبری» پیامک ترمیم.
 *
 * چرا تست دارد؟ این عدد تعیین می‌کند چه کسی واجد ترمیم است و همان چیزی
 * است که در صورتحساب پیامک آرایشگر می‌نشیند. خطای یک‌روزه یا یک صفر
 * اضافه یعنی پیامک به گروه اشتباه یا مصرف اعتبار اضافه.
 *
 * باگ واقعی که این فایل قفل می‌کند: رابط کاربری فقط گزینه‌های ثابت
 * (۳۰/۴۵/۶۰/۹۰/۱۲۰/۱۸۰/۳۶۵) داشت، پس «۱۰ روز» یا «۱۴ روز» ممکن نبود.
 */
describe('parseWinbackMinDays', () => {
  it('هر عددی در بازهٔ مجاز را می‌پذیرد (نه فقط گزینه‌های ثابت قبلی)', () => {
    // دقیقاً همان مثال‌های گزارش‌شدهٔ کاربر
    assert.equal(parseWinbackMinDays('10'), 10);
    assert.equal(parseWinbackMinDays('14'), 14);

    for (const days of [0, 1, 7, 21, 33, 47, 200, 364, 365]) {
      assert.equal(parseWinbackMinDays(String(days)), days);
    }
  });

  it('ارقام فارسی و عربی را به انگلیسی تبدیل می‌کند', () => {
    // کاربر موبایل معمولاً با کیبورد فارسی «۱۴» تایپ می‌کند.
    assert.equal(parseWinbackMinDays('۱۴'), 14);
    assert.equal(parseWinbackMinDays('۱۰'), 10);
    assert.equal(parseWinbackMinDays('٤٥'), 45); // ارقام عربی
  });

  it('ورودی خالی یعنی «مقدار وارد نشده» و null می‌دهد، نه صفر', () => {
    // این تفکیک حیاتی است: صفر یعنی «به همه پیامک بفرست» که دقیقاً
    // برعکس مقصود کاربرِ فیلد خالی است.
    assert.equal(parseWinbackMinDays(''), null);
    assert.equal(parseWinbackMinDays('   '), null);
    assert.equal(parseWinbackMinDays(null), null);
    assert.equal(parseWinbackMinDays(undefined as unknown as null), null);
    assert.equal(parseWinbackMinDays('روز'), null);
  });

  it('مقدار بیشتر از سقف به ۳۶۵ بسته می‌شود (paste راه فرار است)', () => {
    // `maxLength` جلوی تایپ را می‌گیرد ولی paste و autofill را نه.
    assert.equal(parseWinbackMinDays('9999'), WINBACK_MIN_DAYS_MAX);
    assert.equal(parseWinbackMinDays('366'), WINBACK_MIN_DAYS_MAX);
    assert.equal(parseWinbackMinDays('365'), WINBACK_MIN_DAYS_MAX);
  });

  it('کاراکترهای غیرعددی را نادیده می‌گیرد (کاما، فاصله، واحد)', () => {
    assert.equal(parseWinbackMinDays('14 روز'), 14);
    assert.equal(parseWinbackMinDays('14,5'), 145); // فقط ارقام
    assert.equal(parseWinbackMinDays(' 10 '), 10);
  });
});

describe('winbackMinDaysChanged', () => {
  it('دست‌نزدن یعنی تغییر نیست', () => {
    assert.equal(winbackMinDaysChanged(null, 60), false);
  });

  it('مقدار برابر با ذخیره‌شده تغییر نیست؛ متفاوت تغییر است', () => {
    assert.equal(winbackMinDaysChanged(60, 60), false);
    assert.equal(winbackMinDaysChanged(14, 60), true);
    assert.equal(winbackMinDaysChanged(0, 60), true);
  });

  it('وقتی هنوز تنظیمی ذخیره نشده، پیش‌فرض ۶۰ ملاک است', () => {
    assert.equal(winbackMinDaysChanged(60, undefined), false);
    assert.equal(winbackMinDaysChanged(10, undefined), true);
    assert.equal(WINBACK_MIN_DAYS_DEFAULT, 60);
  });
});

describe('خالی در برابر نامعتبر (منطق نمایش خطا در فرم)', () => {
  /**
   * این تفکیک در کامپوننت استفاده می‌شود: `minDaysIsEmpty` و
   * `minDaysIsInvalid`. اگر یکی شوند، همان لحظه که کاربر فیلد را پاک
   * می‌کند تا عدد تازه‌ای بنویسد پیام قرمز می‌بیند — در حالی که پاک‌کردن
   * یک حالت میانی طبیعی است، نه خطا.
   */
  const isEmpty = (raw: string) => raw.trim() === '';
  const isInvalid = (raw: string) =>
    !isEmpty(raw) && parseWinbackMinDays(raw) === null;

  it('رشتهٔ خالی «خالی» است و «نامعتبر» نیست', () => {
    assert.equal(isEmpty(''), true);
    assert.equal(isInvalid(''), false);
    assert.equal(isEmpty('   '), true);
    assert.equal(isInvalid('   '), false);
  });

  it('مقدار غیرعددی نامعتبر است', () => {
    assert.equal(isInvalid('abc'), true);
    assert.equal(isInvalid('روز'), true);
  });

  it('عدد معتبر نه خالی است نه نامعتبر', () => {
    assert.equal(isEmpty('14'), false);
    assert.equal(isInvalid('14'), false);
    assert.equal(isInvalid('۰'), false); // صفر معتبر است
  });
});

describe('describeWinbackMinDays', () => {
  it('برای صفر «بدون شرط» می‌گوید نه «۰ روز نیامده»', () => {
    const text = describeWinbackMinDays(0);
    assert.match(text, /بدون شرط/);
    // نباید پیام گمراه‌کنندهٔ «۰ روز است نیامده» بدهد
    assert.doesNotMatch(text, /۰ روز است نیامده/);
  });

  it('روزها را با ارقام فارسی توضیح می‌دهد', () => {
    const text = describeWinbackMinDays(14);
    assert.match(text, /۱۴/);
    assert.match(text, /نیامده/);
  });
});

describe('WINBACK_MIN_DAYS_PRESETS', () => {
  it('شامل مثال‌های کاربر (۱۰ و ۱۴ روز) است', () => {
    assert.ok(WINBACK_MIN_DAYS_PRESETS.includes(10));
    assert.ok(WINBACK_MIN_DAYS_PRESETS.includes(14));
  });

  it('همه در بازهٔ مجاز و صعودی هستند', () => {
    for (const days of WINBACK_MIN_DAYS_PRESETS) {
      assert.ok(days >= 0 && days <= WINBACK_MIN_DAYS_MAX, `خارج از بازه: ${days}`);
    }
    const sorted = [...WINBACK_MIN_DAYS_PRESETS].sort((a, b) => a - b);
    assert.deepEqual([...WINBACK_MIN_DAYS_PRESETS], sorted);
  });
});
