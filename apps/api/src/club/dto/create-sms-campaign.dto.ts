import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsNotEmpty,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

import {
  SMS_CAMPAIGN_MAX_MESSAGE_LENGTH,
  SMS_CAMPAIGN_MAX_RECIPIENTS,
} from '../constants';

/**
 * ثبت کمپین ارسال گروهی پیامک توسط آرایشگر.
 *
 * `customerIds` شناسه‌های رکورد باشگاه (`club_customers.id`) است؛ سرویس
 * مطمئن می‌شود همه متعلق به همین آرایشگرند و شماره‌های معتبر دارند.
 * سقف ۱۰۰ تا سقف مستندات SMS.ir است و هم در DTO و هم در سرویس اعمال
 * می‌شود (دفاع در دو لایه).
 */
export class CreateSmsCampaignDto {
  @ApiProperty({
    example: 'سلام! جشنواره تخفیف خدمات رنگ این هفته فعال است.',
    description: 'متن پیامک ارسالی',
  })
  @IsString()
  @IsNotEmpty({ message: 'متن پیامک نمی‌تواند خالی باشد' })
  @MaxLength(SMS_CAMPAIGN_MAX_MESSAGE_LENGTH)
  message: string;

  @ApiProperty({
    type: [String],
    example: ['3f1a…-uuid'],
    description: 'شناسهٔ مشتریان انتخاب‌شده از باشگاه مشتریان',
  })
  @IsArray()
  @ArrayNotEmpty({ message: 'حداقل یک مشتری انتخاب کنید' })
  @ArrayMaxSize(SMS_CAMPAIGN_MAX_RECIPIENTS, {
    message: 'حداکثر ۱۰۰ مشتری در هر ارسال مجاز است',
  })
  @IsUUID('4', { each: true, message: 'شناسهٔ مشتری معتبر نیست' })
  customerIds: string[];
}
