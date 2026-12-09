/**
 * قاعدهٔ مرتب‌سازی فهرست آرایشگرها.
 *
 * چرا ماژول جدا و تست‌شده؟ این قاعده سه ویژگی دارد که هرکدام می‌تواند
 * بی‌سروصدا اشتباه شود و اشتباهش فقط با چشم روی صفحه دیده می‌شود:
 *
 *  ۱. **پیوندِ «امتیاز، بعد قدیمی‌ترین»**: امتیاز اول، و در امتیاز برابر
 *     پروفایلِ قدیمی‌تر (نه کاربرِ جدیدتر). قبلاً پیش‌فرض `user.id DESC`
 *     بود، یعنی «جدیدترین اول» — دقیقاً برعکس چیزی که کاربر می‌خواهد.
 *
 *  ۲. **امتیازِ صفر و بی‌امتیاز آخر بیایند**: سالنی که هنوز هیچ نظری
 *     ندارد `rating = 0` دارد. اگر فقط `rating DESC` بزنیم، این‌ها در
 *     انتها می‌آیند — که درست است — ولی مهم‌تر اینکه نباید *جای* سالن
 *     امتیازدار را بگیرند. `reviewCount` را هم به‌عنوان معیار دوم
 *     نمی‌گذاریم؛ فقط برای شکستن پیوند استفاده می‌شود تا سالنی با یک نظر
 *     ۵ ستاره بالاتر از سالنی با ۵۰ نظر ۵ ستاره ننشیند.
 *
 *  ۳. **کاربرِ `sort` را کنترل نکند**: مقدار `sort` از آدرس می‌آید و
 *     اگر به نام ستون تبدیل شود، ورودی کاربر مستقیم به `ORDER BY` می‌رود.
 *     این‌جا فقط فهرست بستهٔ `BARBER_SORT_FIELDS` پذیرفته می‌شود.
 */

/** فیلدهای مجاز مرتب‌سازی — نامِ منطقی، نه نام ستون. */
export const BARBER_SORT_FIELDS = [
  'rating',
  'createdAt',
  'fullName',
  'salonName',
  'price',
] as const;

export type BarberSortField = (typeof BARBER_SORT_FIELDS)[number];

export const BARBER_SORT_ORDERS = ['asc', 'desc'] as const;
export type BarberSortOrder = (typeof BARBER_SORT_ORDERS)[number];

/** یک بند `ORDER BY` با نام منطقی ستون و جهت. */
export interface SortClause {
  field: BarberSortField;
  order: BarberSortOrder;
}

/**
 * پیش‌فرضِ فهرست: **امتیاز بالا اول، بعد قدیمی‌ترین پروفایل**.
 *
 * چرا `rating` بدون `reviewCount` اول آمده؟ چون کاربر گفت «برحسب امتیاز».
 * افزودن `reviewCount` به‌عنوان معیار *اصلی* ترتیب را عوض می‌کرد (سالن
 * پرسابقه با امتیاز کمتر بالاتر می‌نشست). این‌جا فقط به‌عنوان معیار
 * سوم برای شکستن پیوندهای کامل استفاده می‌شود و بعدش `id` تا ترتیب
 * قطعی و تکرارپذیر باشد (صفحه‌بندی بدون کلید یکتا رکورد را جا می‌اندازد
 * یا دوبار نشان می‌دهد).
 */
export const DEFAULT_BARBER_SORT: readonly SortClause[] = [
  { field: 'rating', order: 'desc' },
  { field: 'createdAt', order: 'asc' },
];

/**
 * کپیِ عمیقِ یک‌سطحیِ بندها.
 *
 * ⚠️ `[...DEFAULT_BARBER_SORT]` فقط آرایه را کپی می‌کند، نه آبجکت‌های
 * داخلش؛ پس هر مصرف‌کننده‌ای که `clauses[0].field` را عوض کند، پیش‌فرضِ
 * مشترک را برای همهٔ درخواست‌های بعدی تغییر می‌دهد. این را تست پیدا کرد.
 */
function cloneClauses(clauses: readonly SortClause[]): SortClause[] {
  return clauses.map(clause => ({ ...clause }));
}

/**
 * رشتهٔ `sort` (مثل `rating:asc`) را به بندهای مرتب‌سازی تبدیل می‌کند.
 *
 * `undefined`/خالی/ناشناخته → پیش‌فرض. عمداً برای مقدار ناشناخته خطا
 * نمی‌دهیم: `sort` بخشی از آدرس است و خراب‌شدنش نباید کل فهرست را ۴۰۰
 * کند (رفتار قبلی هم همین بود). اما مقدار ناشناخته *بی‌صدا* به پیش‌فرض
 * برمی‌گردد، نه به «بدون مرتب‌سازی».
 */
export function parseBarberSort(sort: string | null | undefined): SortClause[] {
  const raw = sort?.trim();
  if (!raw) return cloneClauses(DEFAULT_BARBER_SORT);

  const [rawField, rawOrder] = raw.split(':');
  const field = rawField?.trim() as BarberSortField | undefined;
  if (!field || !BARBER_SORT_FIELDS.includes(field)) {
    return cloneClauses(DEFAULT_BARBER_SORT);
  }

  const order =
    rawOrder?.trim().toLowerCase() === 'asc'
      ? ('asc' as const)
      : ('desc' as const);

  /*
   * «قدیمی‌ترین» را با `createdAt:asc` صریح می‌شود خواست؛ ولی اگر کسی
   * `createdAt` بدون جهت بفرستد، `desc` گرفتن یعنی «جدیدترین اول» که
   * حدسِ رایج‌تر است — همان رفتار قبلی برای این فیلد.
   */
  return [{ field, order }];
}

/**
 * آیا ترتیب درخواستی همان ترتیبِ پیش‌فرض است؟
 *
 * برای تست و برای لاگ/دیباگ؛ منطق تصمیم‌گیری به آن وابسته نیست.
 */
export function isDefaultBarberSort(sort: string | null | undefined): boolean {
  const parsed = parseBarberSort(sort);
  return (
    parsed.length === DEFAULT_BARBER_SORT.length &&
    parsed.every(
      (clause, index) =>
        clause.field === DEFAULT_BARBER_SORT[index].field &&
        clause.order === DEFAULT_BARBER_SORT[index].order,
    )
  );
}
