import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

/**
 * تاریخ تولد مشتری باشگاه — فقط `YYYY-MM-DD` میلادی و در بازهٔ منطقی.
 *
 * چرا validator اختصاصی و نه `@Matches` ساده؟
 *  ۱. `new Date('1990-02-30')` در جاوااسکریپت به ۲ مارس «غلت» می‌خورد؛
 *     اگر فقط الگو را چک می‌کردیم، تاریخِ ناموجود بی‌صدا پذیرفته می‌شد و
 *     پیامک تولد روز اشتباه می‌رفت. اینجا با برگشت به رشته مقایسه می‌کنیم
 *     تا ۳۰ فوریه رد شود.
 *  ۲. تاریخ آینده یا سال غیرمنطقی (مثلاً ۱۰۴۰) باید همین‌جا ۴۰۰ بگیرد،
 *     نه اینکه بعداً در پیش‌نمایش پیامک، مشتری «متولد ۱۰۴۰» ظاهر شود.
 *
 * ⚠️ مقدار `null` مجاز است (یعنی «تاریخ را پاک کن») و به این validator
 * نمی‌رسد؛ `@IsOptional()` در DTO آن را می‌پذیرد.
 */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** کاربر باید حداقل این سن را داشته باشد (پیش از این تاریخ، تولد نیست). */
const MIN_YEAR = 1900;

export function isValidClubBirthDate(
  value: unknown,
  now = new Date(),
): boolean {
  if (typeof value !== 'string') return false;

  const match = ISO_DATE.exec(value);
  if (!match) return false;

  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);

  // فوریه ۲۹ در سال غیرکبیسه نباید پذیرفته شود: Date آن را به ۱ مارس
  // منتقل می‌کند و مقایسهٔ رشته‌ای پایین همین را رد می‌کند.
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime())) return false;
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    return false;
  }

  if (year < MIN_YEAR) return false;

  // «امروز» با تقویم میلادی؛ تاریخ تولد آینده معنا ندارد.
  const todayIso = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');

  return value <= todayIso;
}

/**
 * @param validationOptions گزینه‌های class-validator
 */
export function IsClubBirthDate(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isClubBirthDate',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          return isValidClubBirthDate(value);
        },
        defaultMessage(args: ValidationArguments) {
          if (
            typeof args.value === 'string' &&
            ISO_DATE.test(args.value) &&
            !isValidClubBirthDate(args.value)
          ) {
            return 'تاریخ تولد معتبر نیست (قالب درست: YYYY-MM-DD میلادی و نه در آینده)';
          }
          return 'تاریخ تولد باید به شکل YYYY-MM-DD میلادی باشد (مثلاً 1990-03-21)';
        },
      },
    });
  };
}
