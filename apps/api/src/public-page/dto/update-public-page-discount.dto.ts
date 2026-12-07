import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';

import type { DiscountApplicableTo } from '../constants';
import { DISCOUNT_APPLICABLE_TO } from '../constants';

export class UpdatePublicPageDiscountDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-zA-Z0-9_-]{3,32}$/)
  code?: string;

  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(100)
  percentOff?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsIn(DISCOUNT_APPLICABLE_TO)
  applicableTo?: DiscountApplicableTo;

  /**
   * پلن‌های مجاز؛ `null` یا آرایهٔ خالی = همهٔ پلن‌های همان `applicableTo`.
   * (حذف فیلد یعنی «دست نزن».)
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50, { message: 'حداکثر ۵۰ پلن قابل انتخاب است' })
  @ArrayUnique({ message: 'پلن تکراری در فهرست هست' })
  @IsUUID('4', { each: true, message: 'شناسهٔ پلن معتبر نیست' })
  applicablePlanIds?: string[] | null;

  /** برای پاک‌کردن سقفِ کل، مقدار `null` ارسال می‌شود. */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxTotalUses?: number | null;

  /** برای پاک‌کردن سقفِ هر کاربر، مقدار `null` ارسال می‌شود. */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxUsesPerUser?: number | null;

  /** شروع اعتبار (null = بدون محدودیت). */
  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  startsAt?: string | null;

  /** برای حذف انقضا، مقدار `null` ارسال می‌شود. */
  @IsOptional()
  @IsDateString({ strict: true, strictSeparator: true })
  expiresAt?: string | null;
}
