import {
  DEFAULT_BARBER_SORT,
  isDefaultBarberSort,
  parseBarberSort,
} from './barber-sort';

describe('parseBarberSort — ترتیب فهرست آرایشگرها', () => {
  /*
   * این تست جوهرهٔ خواستهٔ کاربر است: «امتیاز، بعد قدیمی‌ترین».
   * اگر روزی کسی پیش‌فرض را به «جدیدترین اول» برگرداند، همین‌جا می‌شکند.
   */
  it('پیش‌فرض: امتیاز نزولی، بعد قدیمی‌ترین پروفایل', () => {
    expect(parseBarberSort(undefined)).toEqual([
      { field: 'rating', order: 'desc' },
      { field: 'createdAt', order: 'asc' },
    ]);
  });

  it('رشتهٔ خالی و فقط-فاصله هم پیش‌فرض می‌دهد', () => {
    for (const empty of ['', '   ', null]) {
      expect(parseBarberSort(empty)).toEqual(DEFAULT_BARBER_SORT);
    }
  });

  it('ترتیب صریح کاربر را دست نمی‌زند', () => {
    expect(parseBarberSort('price:asc')).toEqual([
      { field: 'price', order: 'asc' },
    ]);
    expect(parseBarberSort('salonName:asc')).toEqual([
      { field: 'salonName', order: 'asc' },
    ]);
  });

  it('جهت با حروف بزرگ/کوچک و فاصله هم پذیرفته می‌شود', () => {
    expect(parseBarberSort('createdAt:ASC')).toEqual([
      { field: 'createdAt', order: 'asc' },
    ]);
    expect(parseBarberSort(' rating : desc ')).toEqual([
      { field: 'rating', order: 'desc' },
    ]);
  });

  it('بدون جهت، پیش‌فرضِ همان فیلد نزولی است', () => {
    expect(parseBarberSort('rating')).toEqual([
      { field: 'rating', order: 'desc' },
    ]);
  });

  /*
   * ⚠️ مهم‌ترین تست امنیتی: `sort` از آدرس می‌آید. اگر مقدار خام به
   * `ORDER BY` برسد، ورودی کاربر مستقیم در SQL می‌نشیند. هر نام ناشناخته
   * باید بی‌صدا به پیش‌فرض برگردد، نه به «بدون مرتب‌سازی» و نه خطا.
   */
  it('فیلد ناشناخته به پیش‌فرض برمی‌گردد، نه به SQL خام', () => {
    for (const malicious of [
      'id',
      'password',
      'rating; DROP TABLE user',
      'rating DESC, (SELECT 1)',
      '1=1',
    ]) {
      expect(parseBarberSort(malicious)).toEqual(DEFAULT_BARBER_SORT);
    }
  });

  it('مقدار ناشناخته برای ترتیب هم فقط desc می‌شود', () => {
    expect(parseBarberSort('rating:sideways')).toEqual([
      { field: 'rating', order: 'desc' },
    ]);
  });

  it('همیشه یک آرایهٔ تازه برمی‌گرداند (پیش‌فرض تغییرپذیر نیست)', () => {
    const first = parseBarberSort(undefined);
    first[0].field = 'price';
    // اگر همان آرایهٔ ثابت برگردانده شود، این تغییر به همهٔ درخواست‌های
    // بعدی نشت می‌کرد.
    expect(parseBarberSort(undefined)[0].field).toBe('rating');
  });
});

describe('isDefaultBarberSort', () => {
  it('برای نبود/خالی true است', () => {
    expect(isDefaultBarberSort(undefined)).toBe(true);
    expect(isDefaultBarberSort('')).toBe(true);
  });

  it('برای `rating:desc` صریح، false است (فقط یک بند دارد)', () => {
    // ترتیب پیش‌فرض دو بند دارد؛ یک بند امتیاز، ترتیبِ مساوی‌ها را
    // قطعی نمی‌کند. این تفاوت باید قابل تشخیص باشد.
    expect(isDefaultBarberSort('rating:desc')).toBe(false);
  });

  it('برای ترتیب دیگر false است', () => {
    expect(isDefaultBarberSort('price:asc')).toBe(false);
  });
});
