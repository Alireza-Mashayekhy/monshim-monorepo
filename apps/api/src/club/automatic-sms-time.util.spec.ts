/**
 * تست‌های خالص منطق زمانی پیامک خودکار.
 *
 * چرا این تست‌ها مهم‌اند؟ کل قابلیت «تولد» به یک مقایسهٔ ماه/روز وابسته
 * است. اگر آن مقایسه اشتباه باشد، پیامک تولد یا هیچ‌وقت نمی‌رود یا هر روز
 * می‌رود — و هیچ تست HTTP‌ای این را با تقویم واقعی نمی‌سنجد.
 *
 * نکتهٔ TZ: تست‌ها با `Asia/Tehran` صریح کار می‌کنند؛ اینجا ساعت سرور
 * مهم نیست، چون تابع مستقل از TZ سرور محاسبه می‌کند.
 */
import {
  automaticSmsDedupeKey,
  daysBetweenIso,
  isEligibleForWinback,
  isSameAnniversary,
  isSendTimeReached,
  tehranDateParts,
  toPersianDateText,
} from './automatic-sms-time.util';

describe('isSameAnniversary', () => {
  it('روز و ماه برابر را سالگرد می‌داند', () => {
    expect(isSameAnniversary(5, 12, { month: 5, day: 12 })).toBe(true);
  });

  it('ماه یا روز متفاوت را سالگرد نمی‌داند (حتی با یک روز اختلاف)', () => {
    expect(isSameAnniversary(5, 12, { month: 5, day: 13 })).toBe(false);
    expect(isSameAnniversary(5, 12, { month: 6, day: 12 })).toBe(false);
    // سال مهم نیست — فقط ماه/روز
    expect(isSameAnniversary(1, 1, { month: 1, day: 1 })).toBe(true);
  });

  it('۲۹ فوریه در سال غیرکبیسه با ۱ مارس هم‌سالگرد حساب می‌شود', () => {
    // بدون این قاعده، متولد ۲۹ فوریه هر چهار سال یک‌بار پیامک می‌گرفت.
    expect(isSameAnniversary(2, 29, { month: 3, day: 1 })).toBe(true);
    expect(isSameAnniversary(2, 29, { month: 2, day: 28 })).toBe(false);
    expect(isSameAnniversary(2, 29, { month: 2, day: 29 })).toBe(true);
  });

  it('۲۹ فوریه در سال کبیسه هم با ۲۹ فوریه کار می‌کند', () => {
    // ۲۰۲۴ کبیسه است
    expect(isSameAnniversary(2, 29, { month: 2, day: 29 })).toBe(true);
  });
});

describe('tehranDateParts', () => {
  it('نیمه‌شب UTC را «همان روز» در تهران نمی‌بیند (۳:۳۰ جلوتر)', () => {
    // 2025-03-01T00:00Z = 2025-03-01 03:30 تهران
    const parts = tehranDateParts(new Date('2025-03-01T00:00:00Z'));
    expect(parts.isoDate).toBe('2025-03-01');
    expect(parts.hour).toBe(3);
  });

  it('۲۱:۰۰ UTC یک روز قبل = نیمه‌شب تهران روز بعد', () => {
    // 2025-02-28T21:00Z = 2025-03-01 00:30 تهران → «امروز» عوض شده
    const parts = tehranDateParts(new Date('2025-02-28T21:00:00Z'));
    expect(parts.isoDate).toBe('2025-03-01');
    expect(parts.hour).toBe(0);
  });

  it('روز و ماه را درست برمی‌گرداند (برای مقایسهٔ سالگرد)', () => {
    const parts = tehranDateParts(new Date('2025-07-05T08:00:00Z'));
    expect(parts).toMatchObject({ year: 2025, month: 7, day: 5 });
  });

  it('ساعت ۹ صبح تهران = ۰۵:۳۰ UTC (تهران +۳:۳۰)', () => {
    // تأییدِ ریاضی: ۰۵:۳۰ UTC + ۳:۳۰ = ۰۹:۰۰ تهران
    const parts = tehranDateParts(new Date('2025-07-05T05:30:00Z'));
    expect(parts.hour).toBe(9);
    expect(parts.minute).toBe(0);
    // و ۰۵:۰۰ UTC = ۰۸:۳۰ تهران (نیم ساعت جلوتر)
    const earlier = tehranDateParts(new Date('2025-07-05T05:00:00Z'));
    expect(earlier.hour).toBe(8);
    expect(earlier.minute).toBe(30);
  });
});

describe('isSendTimeReached', () => {
  it('قبل از ساعت ۹ تهران هنوز نرسیده است', () => {
    // 08:59 تهران = 05:29 UTC
    expect(isSendTimeReached(new Date('2025-07-05T05:29:00Z'), 9)).toBe(false);
  });

  it('دقیقاً ساعت ۹ تهران رسیده است', () => {
    expect(isSendTimeReached(new Date('2025-07-05T05:30:00Z'), 9)).toBe(true);
  });

  it('بعد از ساعت ۹ تهران رسیده است', () => {
    expect(isSendTimeReached(new Date('2025-07-05T10:00:00Z'), 9)).toBe(true);
  });

  it('روی سرور UTC هم «ساعت ۹ تهران» را درست می‌فهمد', () => {
    // 04:00 UTC = 07:30 تهران → نرسیده، هرچند ساعت UTC ۴ است
    expect(isSendTimeReached(new Date('2025-07-05T04:00:00Z'), 9)).toBe(false);
    // 07:00 UTC = 10:30 تهران → رسیده
    expect(isSendTimeReached(new Date('2025-07-05T07:00:00Z'), 9)).toBe(true);
  });
});

describe('daysBetweenIso', () => {
  it('فاصلهٔ روزها را درست می‌دهد', () => {
    expect(daysBetweenIso('2025-01-01', '2025-01-31')).toBe(30);
    expect(daysBetweenIso('2025-01-31', '2025-01-01')).toBe(-30);
    expect(daysBetweenIso('2025-01-01', '2025-01-01')).toBe(0);
  });

  it('از مرز ماه و سال عبور می‌کند', () => {
    expect(daysBetweenIso('2024-12-31', '2025-01-01')).toBe(1);
    expect(daysBetweenIso('2024-02-28', '2024-03-01')).toBe(2); // ۲۰۲۴ کبیسه
    expect(daysBetweenIso('2025-02-28', '2025-03-01')).toBe(1); // غیرکبیسه
  });

  it('ورودی نامعتبر → NaN (تا فراخوان متوجه شود)', () => {
    expect(daysBetweenIso('not-a-date', '2025-01-01')).toBeNaN();
    expect(daysBetweenIso('2025-01-01', '2025-1-1')).toBeNaN();
  });
});

describe('isEligibleForWinback', () => {
  it('بدون سابقهٔ مراجعه واجد نیست', () => {
    expect(
      isEligibleForWinback({
        lastVisitIso: null,
        referenceDateIso: '2025-06-01',
        minDaysSinceLastVisit: 60,
      }),
    ).toBe(false);
  });

  it('مراجعهٔ اخیرتر از بازه واجد نیست', () => {
    expect(
      isEligibleForWinback({
        lastVisitIso: '2025-05-15',
        referenceDateIso: '2025-06-01',
        minDaysSinceLastVisit: 60,
      }),
    ).toBe(false);
  });

  it('مراجعهٔ قدیمی‌تر از بازه واجد است', () => {
    expect(
      isEligibleForWinback({
        lastVisitIso: '2025-01-01',
        referenceDateIso: '2025-06-01',
        minDaysSinceLastVisit: 60,
      }),
    ).toBe(true);
  });

  it('دقیقاً روی مرز بازه واجد است (>= نه >)', () => {
    // ۶۰ روز قبل دقیقاً
    expect(
      isEligibleForWinback({
        lastVisitIso: '2025-04-02',
        referenceDateIso: '2025-06-01',
        minDaysSinceLastVisit: 60,
      }),
    ).toBe(true);
  });

  it('بازهٔ صفر یعنی «هر کسی که سابقه دارد» واجد است', () => {
    expect(
      isEligibleForWinback({
        lastVisitIso: '2025-05-31',
        referenceDateIso: '2025-06-01',
        minDaysSinceLastVisit: 0,
      }),
    ).toBe(true);
  });

  it('مراجعهٔ «آینده» (دادهٔ خراب) واجد نیست، نه اینکه استثنا بدهد', () => {
    expect(
      isEligibleForWinback({
        lastVisitIso: '2025-12-01',
        referenceDateIso: '2025-06-01',
        minDaysSinceLastVisit: 60,
      }),
    ).toBe(false);
  });
});

describe('toPersianDateText', () => {
  // تبدیل سادهٔ نمونه — خود jalaali-js تست‌شده است؛ اینجا فقط قالب.
  const fakeJalaali = (gy: number) => ({ jy: gy - 621, jm: 5, jd: 12 });

  it('تاریخ میلادی را به قالب شمسی برمی‌گرداند', () => {
    expect(toPersianDateText('2025-08-03', fakeJalaali)).toBe('1404/05/12');
  });

  it('خالی/نامعتبر → خط تیره (نه استثنا)', () => {
    expect(toPersianDateText(null, fakeJalaali)).toBe('—');
    expect(toPersianDateText('', fakeJalaali)).toBe('—');
    expect(toPersianDateText('bad', fakeJalaali)).toBe('—');
  });

  it('اگر تبدیل خطا بدهد، ورودی خام برمی‌گردد', () => {
    const throwing = () => {
      throw new Error('boom');
    };
    expect(toPersianDateText('2025-08-03', throwing)).toBe('2025-08-03');
  });
});

describe('automaticSmsDedupeKey', () => {
  it('برای هر گیرنده/چرخه یکتا است', () => {
    const a = automaticSmsDedupeKey({
      kind: 'birthday',
      customerId: '42',
      cycleKey: '2025-07-05',
    });
    const b = automaticSmsDedupeKey({
      kind: 'birthday',
      customerId: '42',
      cycleKey: '2025-07-06',
    });
    expect(a).not.toBe(b);
  });

  it('سال بعد دوباره مجاز است (چرخهٔ جدید = کلید جدید)', () => {
    const thisYear = automaticSmsDedupeKey({
      kind: 'birthday',
      customerId: '42',
      cycleKey: '2025-07-05',
    });
    const nextYear = automaticSmsDedupeKey({
      kind: 'birthday',
      customerId: '42',
      cycleKey: '2026-07-05',
    });
    expect(thisYear).not.toBe(nextYear);
  });

  it('نوع پیامک در کلید هست (تولد و ترمیم همدیگر را بلاک نکنند)', () => {
    const birthday = automaticSmsDedupeKey({
      kind: 'birthday',
      customerId: '42',
      cycleKey: '2025-07',
    });
    const winback = automaticSmsDedupeKey({
      kind: 'winback',
      customerId: '42',
      cycleKey: '2025-07',
    });
    expect(birthday).not.toBe(winback);
  });

  it('طول کلید زیر سقف ستون (۱۹۰) می‌ماند', () => {
    const key = automaticSmsDedupeKey({
      kind: 'winback',
      customerId: '9999999999',
      cycleKey: 'manual:2025-07-05:1750000000000',
    });
    expect(key.length).toBeLessThan(190);
  });
});
