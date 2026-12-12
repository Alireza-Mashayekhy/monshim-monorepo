import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  addDaysIso,
  addJalaliMonths,
  DATE_PRESETS,
  formatPersianLong,
  formatPersianShort,
  isValidIsoDate,
  isWithinSchedulingRange,
  maxScheduledIso,
  tehranTodayIso,
} from './winback-date.ts';

/**
 * قرارداد انتخاب «روز ارسال» پیامک ترمیم.
 *
 * چرا مهم است: این توابع تعیین می‌کنند پیامک کدام روز برود. یک روز خطا
 * در تبدیل تاریخ = پیامک زودتر/دیرتر از قراری که کاربر گذاشته، و در
 * حالت تبدیل شمسی، ممکن است اصلاً وارد فهرست cron نشود.
 */

describe('isValidIsoDate', () => {
  it('تاریخ درست را می‌پذیرد', () => {
    assert.equal(isValidIsoDate('2026-01-20'), true);
    assert.equal(isValidIsoDate('2024-02-29'), true); // کبیسه
  });

  it('تاریخ ناموجود را رد می‌کند (نه اینکه غلت بزند)', () => {
    // بدون این بررسی، JS «2025-02-30» را به ۲ مارس تبدیل می‌کند و
    // پیامک یک روز دیگر می‌رفت.
    assert.equal(isValidIsoDate('2025-02-30'), false);
    assert.equal(isValidIsoDate('2025-13-01'), false);
    assert.equal(isValidIsoDate('2025-00-10'), false);
    assert.equal(isValidIsoDate('2025-02-29'), false); // غیرکبیسه
  });

  it('قالب‌های نامعتبر را رد می‌کند', () => {
    assert.equal(isValidIsoDate(''), false);
    assert.equal(isValidIsoDate('1404/09/29'), false); // شمسی
    assert.equal(isValidIsoDate('2025-1-1'), false); // بدون صفر
    assert.equal(isValidIsoDate('not-a-date'), false);
  });
});

describe('addDaysIso', () => {
  it('روزها را اضافه می‌کند', () => {
    assert.equal(addDaysIso('2026-01-20', 1), '2026-01-21');
    assert.equal(addDaysIso('2026-01-20', 0), '2026-01-20');
  });

  it('از مرز ماه و سال عبور می‌کند', () => {
    assert.equal(addDaysIso('2025-12-31', 1), '2026-01-01');
    assert.equal(addDaysIso('2024-02-28', 1), '2024-02-29'); // کبیسه
    assert.equal(addDaysIso('2025-02-28', 1), '2025-03-01'); // غیرکبیسه
  });

  it('روز منفی هم کار می‌کند', () => {
    assert.equal(addDaysIso('2026-01-01', -1), '2025-12-31');
  });
});

describe('tehranTodayIso', () => {
  it('قالب YYYY-MM-DD می‌دهد', () => {
    const today = tehranTodayIso(new Date('2026-01-20T10:00:00Z'));
    assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
  });

  it('گذر از نیمه‌شب تهران را درست می‌فهمد (UTC +۳:۳۰)', () => {
    // 2026-01-19T20:00Z → تهران 23:30 همان روز
    assert.equal(
      tehranTodayIso(new Date('2026-01-19T20:00:00Z')),
      '2026-01-19',
    );
    // 2026-01-19T21:00Z → تهران 00:30 روز بعد
    assert.equal(
      tehranTodayIso(new Date('2026-01-19T21:00:00Z')),
      '2026-01-20',
    );
  });
});

describe('formatPersianShort', () => {
  it('روز و نام ماه شمسی می‌دهد', () => {
    const text = formatPersianShort('2026-01-20');
    assert.match(text, /^\d+ \S+$|^[۰-۹]+ \S+$/);
    assert.ok(!text.includes('/'), 'نباید قالب YYYY/MM/DD باشد');
  });

  it('ورودی نامعتبر → خط تیره (نه استثنا)', () => {
    assert.equal(formatPersianShort('bad'), '—');
    assert.equal(formatPersianShort(''), '—');
    assert.equal(formatPersianShort('2025-02-30'), '—');
  });
});

describe('formatPersianLong', () => {
  it('روز هفته و سال هم دارد', () => {
    const text = formatPersianLong('2026-01-20');
    assert.ok(
      /یکشنبه|دوشنبه|سه‌شنبه|چهارشنبه|پنجشنبه|جمعه|شنبه/.test(text),
      `روز هفته نیامد: ${text}`,
    );
  });

  it('ورودی نامعتبر → خط تیره', () => {
    assert.equal(formatPersianLong('nope'), '—');
  });
});

describe('DATE_PRESETS', () => {
  it('هر میان‌بر تاریخ معتبر و آینده می‌دهد', () => {
    const today = '2026-01-20';
    for (const preset of DATE_PRESETS) {
      const built = preset.build(today);
      assert.ok(isValidIsoDate(built), `${preset.id} تاریخ نامعتبر داد`);
      assert.ok(built > today, `${preset.id} باید بعد از امروز باشد`);
    }
  });

  it('برچسب‌ها یکتا هستند', () => {
    const ids = DATE_PRESETS.map(preset => preset.id);
    assert.equal(new Set(ids).size, ids.length);
  });
});

describe('maxScheduledIso', () => {
  it('یک سال بعد است و از امروز جلوتر', () => {
    const today = '2026-01-20';
    const max = maxScheduledIso(today);
    assert.ok(isValidIsoDate(max));
    assert.ok(max > today);
    assert.equal(max, '2027-01-21');
  });
});

describe('isWithinSchedulingRange', () => {
  const today = '2026-01-20';
  const max = maxScheduledIso(today); // 2027-01-21

  it('امروز مجاز است (ارسال همان روز)', () => {
    assert.equal(isWithinSchedulingRange(today, today, max), true);
  });

  it('روزهای آینده تا سقف مجازند', () => {
    assert.equal(
      isWithinSchedulingRange(addDaysIso(today, 1), today, max),
      true,
    );
    assert.equal(isWithinSchedulingRange(max, today, max), true);
  });

  it('دیروز و بعد از سقف مجاز نیستند', () => {
    assert.equal(
      isWithinSchedulingRange(addDaysIso(today, -1), today, max),
      false,
    );
    assert.equal(
      isWithinSchedulingRange(addDaysIso(max, 1), today, max),
      false,
    );
  });

  it('تاریخ نامعتبر مجاز نیست', () => {
    assert.equal(isWithinSchedulingRange('2026-02-30', today, max), false);
    assert.equal(isWithinSchedulingRange('', today, max), false);
  });
});

describe('addJalaliMonths', () => {
  it('داخل سال جابه‌جا می‌شود', () => {
    assert.deepEqual(addJalaliMonths(1404, 5, 1), { jy: 1404, jm: 6 });
    assert.deepEqual(addJalaliMonths(1404, 5, -1), { jy: 1404, jm: 4 });
  });

  it('از اسفند به فروردین سال بعد می‌رود', () => {
    assert.deepEqual(addJalaliMonths(1404, 12, 1), { jy: 1405, jm: 1 });
  });

  it('از فروردین به اسفند سال قبل برمی‌گردد', () => {
    assert.deepEqual(addJalaliMonths(1404, 1, -1), { jy: 1403, jm: 12 });
  });

  it('چند ماه دورتر هم درست است', () => {
    assert.deepEqual(addJalaliMonths(1404, 11, 3), { jy: 1405, jm: 2 });
    assert.deepEqual(addJalaliMonths(1404, 2, -13), { jy: 1403, jm: 1 });
  });
});
