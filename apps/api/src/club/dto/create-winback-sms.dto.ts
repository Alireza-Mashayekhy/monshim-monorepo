import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import {
  AUTOMATIC_SMS_MAX_MESSAGE_LENGTH,
  WINBACK_MIN_DAYS_MIN,
} from '../automatic-sms.constants';

/**
 * درخواست ارسال «ترمیم» با **تاریخ دلخواه** برای مشتریان انتخاب‌شده.
 *
 * جریان: آرایشگر مشتریان را انتخاب می‌کند → تاریخ و متن را می‌نویسد →
 * سرویس پیش‌نمایش می‌دهد (چه کسی واجد است) → ردیف‌ها با status=scheduled
 * و `scheduledOn` ذخیره می‌شوند → در آن روز ساعت ۹ صبح تهران، cron
 * آن‌ها را ارسال می‌کند.
 */
export class CreateWinbackSmsDto {
  @ApiProperty({
    type: [String],
    description: 'شناسهٔ مشتریان باشگاه (club_customers.id)',
  })
  @IsArray()
  @ArrayNotEmpty({ message: 'حداقل یک مشتری انتخاب کنید' })
  @ArrayMaxSize(100, { message: 'حداکثر ۱۰۰ مشتری در هر ارسال مجاز است' })
  @IsUUID('4', { each: true, message: 'شناسهٔ مشتری معتبر نیست' })
  customerIds: string[];

  @ApiPropertyOptional({
    description:
      'حداقل روزهای گذشته از آخرین مراجعه؛ مشتری با مراجعهٔ تازه‌تر واجد نیست',
    minimum: WINBACK_MIN_DAYS_MIN,
    default: 60,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(WINBACK_MIN_DAYS_MIN)
  @Max(365)
  minDaysSinceLastVisit?: number;

  @ApiProperty({
    example: '2026-01-20',
    description:
      'تاریخ ارسال با تقویم میلادی به شکل YYYY-MM-DD (همان روز، ساعت ۹ صبح تهران)',
  })
  @IsString({ message: 'تاریخ ارسال الزامی است' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'تاریخ ارسال باید به شکل YYYY-MM-DD باشد',
  })
  scheduledOn: string;

  @ApiPropertyOptional({
    description: 'متن سفارشی؛ خالی = متن ذخیره‌شده در تنظیمات',
  })
  @IsOptional()
  @IsString()
  @MaxLength(AUTOMATIC_SMS_MAX_MESSAGE_LENGTH)
  message?: string;
}

/**
 * پیش‌نمایش ترمیم — همان ورودی، منهای تاریخ.
 *
 * چرا `OmitType` و نه ارث‌بری ساده؟ چون پیش‌نمایش **قبل** از انتخاب تاریخ
 * هم باید کار کند؛ اگر تاریخ اجباری می‌شد، کاربر برای دیدن «چه کسی واجد
 * است» مجبور بود اول تاریخ بزند — یک گام اضافه که حس «راحت‌بودن» را
 * از بین می‌برد.
 */
export class PreviewWinbackSmsDto extends OmitType(CreateWinbackSmsDto, [
  'scheduledOn',
] as const) {}
