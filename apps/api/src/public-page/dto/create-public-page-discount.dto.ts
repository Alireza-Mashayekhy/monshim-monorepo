import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';

import type { DiscountApplicableTo } from '../constants';
import { DISCOUNT_APPLICABLE_TO } from '../constants';

export class CreatePublicPageDiscountDto {
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{3,32}$/)
  code: string;

  @IsInt()
  @Min(1)
  @Max(100)
  percentOff: number;

  /** برای کدام خرید(ها) معتبر باشد (پیش‌فرض: فقط صفحهٔ اختصاصی). */
  @IsOptional()
  @IsIn(DISCOUNT_APPLICABLE_TO)
  applicableTo?: DiscountApplicableTo;

  /**
   * پلن‌های مجاز (`subscription_plans.id`). خالی/حذف‌شده = همهٔ پلن‌های
   * همان `applicableTo`.
   *
   * مثال: کد «SUMMER59» با `applicableTo: 'SUBSCRIPTION'` و
   * `applicablePlanIds: [<id پلن آغاز>]` فقط روی پلن ۵۹٬۰۰۰ تومانی
   * کار می‌کند و روی بقیهٔ پلن‌های پیامکی پیام روشن می‌دهد.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50, { message: 'حداکثر ۵۰ پلن قابل انتخاب است' })
  @ArrayUnique({ message: 'پلن تکراری در فهرست هست' })
  @IsUUID('4', { each: true, message: 'شناسهٔ پلن معتبر نیست' })
  applicablePlanIds?: string[] | null;

  /** سقف کل استفاده‌های موفق (NULL/حذف‌شده = نامحدود). */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxTotalUses?: number | null;

  /** سقف استفادهٔ هر کاربر (NULL/حذف‌شده = نامحدود). */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxUsesPerUser?: number | null;

  /** شروع اعتبار (null = بدون محدودیت). */
  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  startsAt?: string | null;

  /** تاریخ انقضا (ISO؛ NULL/حذف‌شده = بدون انقضا). */
  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  expiresAt?: string | null;
}
