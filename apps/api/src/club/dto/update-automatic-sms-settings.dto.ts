import { BadRequestException } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import {
  AUTOMATIC_SMS_MAX_MESSAGE_LENGTH,
  AUTOMATIC_SMS_MIN_MESSAGE_LENGTH,
  WINBACK_DAY_OF_MONTH_MAX,
  WINBACK_DAY_OF_MONTH_MIN,
  WINBACK_MIN_DAYS_MAX,
  WINBACK_MIN_DAYS_MIN,
} from '../automatic-sms.constants';
import { findUnknownPlaceholders } from '../sms-template.util';

/**
 * به‌روزرسانی تنظیمات پیامک خودکار.
 *
 * ⚠️ اعتبارسنجی جای‌نگهدارها اینجا **در سطح DTO** انجام می‌شود، نه در
 * سرویس: اگر متن `{{نام}}` (فارسی/ناشناخته) داشته باشد باید همان لحظه
 * با ۴۰۰ رد شود، نه بعداً وقتی cron شبانه پیامک خام به مشتری می‌فرستد.
 */
export class UpdateAutomaticSmsSettingsDto {
  @ApiPropertyOptional({ description: 'فعال‌سازی پیامک تولد' })
  @IsOptional()
  @IsBoolean()
  birthdayEnabled?: boolean;

  @ApiPropertyOptional({ description: 'متن پیامک تولد با جای‌نگهدارهای مجاز' })
  @IsOptional()
  @IsString()
  @MinLength(AUTOMATIC_SMS_MIN_MESSAGE_LENGTH, {
    message: 'متن پیامک تولد خیلی کوتاه است',
  })
  @MaxLength(AUTOMATIC_SMS_MAX_MESSAGE_LENGTH, {
    message: 'متن پیامک تولد حداکثر ۵۰۰ کاراکتر است',
  })
  birthdayMessage?: string;

  @ApiPropertyOptional({ description: 'فعال‌سازی پیامک ترمیم' })
  @IsOptional()
  @IsBoolean()
  winbackEnabled?: boolean;

  @ApiPropertyOptional({ description: 'متن پیامک ترمیم' })
  @IsOptional()
  @IsString()
  @MinLength(AUTOMATIC_SMS_MIN_MESSAGE_LENGTH)
  @MaxLength(AUTOMATIC_SMS_MAX_MESSAGE_LENGTH)
  winbackMessage?: string;

  @ApiPropertyOptional({
    minimum: WINBACK_DAY_OF_MONTH_MIN,
    maximum: WINBACK_DAY_OF_MONTH_MAX,
    description: 'روز ماه برای اجرای ترمیم (۱ تا ۲۸)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(WINBACK_DAY_OF_MONTH_MIN, { message: 'روز ماه حداقل ۱ است' })
  @Max(WINBACK_DAY_OF_MONTH_MAX, {
    message: 'روز ماه حداکثر ۲۸ است تا در همهٔ ماه‌ها معتبر باشد',
  })
  winbackDayOfMonth?: number;

  @ApiPropertyOptional({
    minimum: WINBACK_MIN_DAYS_MIN,
    maximum: WINBACK_MIN_DAYS_MAX,
    description: 'حداقل روزهای گذشته از آخرین مراجعه',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(WINBACK_MIN_DAYS_MIN)
  @Max(WINBACK_MIN_DAYS_MAX)
  winbackMinDays?: number;
}

/**
 * اعتبارسنجی جای‌نگهدارهای متن — در سرویس صدا زده می‌شود تا هم برای
 * تنظیمات و هم برای پیش‌نمایش یکسان باشد.
 *
 * (class-validator برای «متن باید فقط شامل جای‌نگهدارهای مجاز باشد» دکوریتور
 * آماده ندارد و یک دکوریتور سفارشی برای یک قاعدهٔ واحد، پیچیدگی بی‌دلیل
 * اضافه می‌کرد.)
 */
export function assertTemplatePlaceholders(
  fieldLabel: string,
  text: string | undefined,
  allowed: readonly string[],
): void {
  if (!text) return;
  const unknown = findUnknownPlaceholders(
    text,
    allowed as Parameters<typeof findUnknownPlaceholders>[1],
  );
  if (unknown.length > 0) {
    throw new InvalidPlaceholderError(fieldLabel, unknown);
  }
}

/**
 * خطای جای‌نگهدار ناشناخته.
 *
 * ⚠️ عمداً از `BadRequestException` ارث می‌برد: نسخهٔ اول این کلاس یک
 * `Error` ساده بود و کامنت می‌گفت «سرویس تبدیلش می‌کند» — ولی آن تبدیل
 * هیچ‌جا نوشته نشده بود، پس متن با جای‌نگهدار نامعتبر به **۵۰۰** می‌خورد
 * نه ۴۰۰. ارث‌بری مستقیم یعنی هر فراخوان (تنظیمات، پیش‌نمایش، ثبت) از
 * ابتدا رفتار درست دارد و کسی نمی‌تواند فراموشش کند.
 */
export class InvalidPlaceholderError extends BadRequestException {
  constructor(
    public readonly fieldLabel: string,
    public readonly placeholders: string[],
  ) {
    super(
      `${fieldLabel}: جای‌نگهدار ناشناخته ${placeholders
        .map(name => `{{${name}}}`)
        .join('، ')}`,
    );
  }
}
