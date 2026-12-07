/**
 * تست‌های خالص منطق قالب متن پیامک خودکار.
 *
 * چرا اینجا و نه در تست HTTP؟ بدترین حالت این قابلیت این است که جای‌نگهدار
 * ناشناخته (مثلاً `{{نام}}` فارسی) به‌صورت خام برای مشتری ارسال شود. این
 * تست‌ها همان محافظ را می‌سنجند.
 */
import {
  DEFAULT_BIRTHDAY_TEMPLATE,
  DEFAULT_WINBACK_TEMPLATE,
  findUnknownPlaceholders,
  renderTemplate,
  TEMPLATE_PLACEHOLDERS,
  usedPlaceholders,
} from './sms-template.util';

const ALLOWED_BIRTHDAY = ['customerName', 'salonName'] as const;
const ALLOWED_WINBACK = ['customerName', 'salonName', 'lastVisit'] as const;

describe('findUnknownPlaceholders', () => {
  it('جای‌نگهدارهای مجاز را خطا نمی‌دهد', () => {
    expect(
      findUnknownPlaceholders('سلام {{customerName}}', ALLOWED_BIRTHDAY),
    ).toEqual([]);
  });

  it('جای‌نگهدار ناشناخته را پیدا می‌کند', () => {
    expect(findUnknownPlaceholders('سلام {{نام}}', ALLOWED_BIRTHDAY)).toEqual([
      'نام',
    ]);
  });

  it('فاصلهٔ داخل آکولاد را می‌پذیرد ({{ customerName }})', () => {
    expect(
      findUnknownPlaceholders('سلام {{ customerName }}', ALLOWED_BIRTHDAY),
    ).toEqual([]);
  });

  it('چند ناشناخته را یکتا برمی‌گرداند', () => {
    expect(
      findUnknownPlaceholders('{{foo}} و {{bar}} و {{foo}}', ALLOWED_BIRTHDAY),
    ).toEqual(['foo', 'bar']);
  });

  it('lastVisit در متن تولد مجاز نیست (معنا ندارد)', () => {
    expect(findUnknownPlaceholders('{{lastVisit}}', ALLOWED_BIRTHDAY)).toEqual([
      'lastVisit',
    ]);
  });

  it('متن بدون جای‌نگهدار خطا ندارد', () => {
    expect(
      findUnknownPlaceholders('سلام، تولدت مبارک', ALLOWED_BIRTHDAY),
    ).toEqual([]);
  });

  it('آکولاد تنها/نیمه‌باز خطا نمی‌دهد (فقط الگوی کامل)', () => {
    expect(findUnknownPlaceholders('{تولد} {{ ', ALLOWED_BIRTHDAY)).toEqual([]);
  });
});

describe('renderTemplate', () => {
  it('هر جای‌نگهدار را با مقدارش عوض می‌کند', () => {
    expect(
      renderTemplate('{{customerName}} از {{salonName}}', {
        customerName: 'سارا',
        salonName: 'آرامش',
      }),
    ).toBe('سارا از آرامش');
  });

  it('همان جای‌نگهدار چندبار تکرار شود، همه عوض می‌شوند', () => {
    expect(
      renderTemplate('{{customerName}}! {{customerName}} عزیز', {
        customerName: 'مینا',
      }),
    ).toBe('مینا! مینا عزیز');
  });

  it('مقدار نبودن → متن خام می‌ماند (نه خالی، نه «undefined»)', () => {
    // ⚠️ عمدی: اگر خالی می‌شد، «سلام ، تولدت» می‌رفت. با خام ماندن،
    // مسیر اعتبارسنجی/لاگ می‌تواند آن را تشخیص دهد.
    expect(renderTemplate('سلام {{customerName}}', {})).toBe(
      'سلام {{customerName}}',
    );
  });

  it('فاصلهٔ داخل آکولاد در خروجی نادیده گرفته می‌شود', () => {
    expect(renderTemplate('{{ customerName }}', { customerName: 'علی' })).toBe(
      'علی',
    );
  });

  it('مقدار خالی رشته، عمداً جایگزین می‌شود', () => {
    expect(renderTemplate('[{{customerName}}]', { customerName: '' })).toBe(
      '[]',
    );
  });

  it('کلید ناشناخته در مقادیر (مثلاً {{x}}) جایگزین نمی‌شود', () => {
    // تایپ‌سیستم فقط کلیدهای مجاز را می‌پذیرد، اما رانتایم
    // هم نباید چیزی را نصفه جایگزین کند.
    const values = { customerName: 'سارا' } as Record<string, string>;
    expect(renderTemplate('[{{x}}]', values)).toBe('[{{x}}]');
  });
});

describe('usedPlaceholders', () => {
  it('جای‌نگهدارهای استفاده‌شده را یکتا برمی‌گرداند', () => {
    expect(
      usedPlaceholders('{{customerName}} و {{salonName}} و {{customerName}}'),
    ).toEqual(['customerName', 'salonName']);
  });
});

describe('قالب‌های پیش‌فرض', () => {
  it('قالب تولد فقط از جای‌نگهدارهای مجاز خودش استفاده می‌کند', () => {
    expect(
      findUnknownPlaceholders(DEFAULT_BIRTHDAY_TEMPLATE, ALLOWED_BIRTHDAY),
    ).toEqual([]);
  });

  it('قالب ترمیم فقط از جای‌نگهدارهای مجاز خودش استفاده می‌کند', () => {
    expect(
      findUnknownPlaceholders(DEFAULT_WINBACK_TEMPLATE, ALLOWED_WINBACK),
    ).toEqual([]);
  });

  it('قالب تولد با مقادیر نمونه کاملاً جای‌گذاری می‌شود', () => {
    const rendered = renderTemplate(DEFAULT_BIRTHDAY_TEMPLATE, {
      customerName: 'سارا',
      salonName: 'آرامش',
    });
    expect(rendered).toContain('سارا');
    expect(rendered).toContain('آرامش');
    expect(rendered).not.toContain('{{');
  });

  it('قالب ترمیم شامل تاریخ آخرین مراجعه است', () => {
    const rendered = renderTemplate(DEFAULT_WINBACK_TEMPLATE, {
      customerName: 'سارا',
      salonName: 'آرامش',
      lastVisit: '۱۴۰۴/۰۵/۱۲',
    });
    expect(rendered).toContain('۱۴۰۴/۰۵/۱۲');
    expect(rendered).not.toContain('{{');
  });

  it('همهٔ کلیدهای TEMPLATE_PLACEHOLDERS برچسب فارسی دارند', () => {
    for (const [key, label] of Object.entries(TEMPLATE_PLACEHOLDERS)) {
      expect(label.trim().length).toBeGreaterThan(0);
      expect(key).toMatch(/^[a-zA-Z]+$/);
    }
  });
});
