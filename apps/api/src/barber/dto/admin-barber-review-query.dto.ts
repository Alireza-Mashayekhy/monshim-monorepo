import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';
import { QueryDto } from 'src/common/database/query';

import { BarberReviewStatus } from '../entities/barber-review.entity';

/** تب «همه» در پنل ادمین؛ معادل «بدون فیلتر وضعیت». */
export const ADMIN_REVIEW_STATUS_ALL = 'all' as const;

const STATUS_VALUES = [
  BarberReviewStatus.PENDING,
  BarberReviewStatus.APPROVED,
  BarberReviewStatus.REJECTED,
  ADMIN_REVIEW_STATUS_ALL,
] as const;

/**
 * کوئری لیست نظرات در پنل ادمین.
 *
 * چرا DTO جدا و چرا `status` اینجا اعلام می‌شود؟
 * -------------------------------------------------
 * کنترلر قبلاً `status` را با `@Query('status')` می‌خواند، اما `QueryDto` این
 * فیلد را نداشت. `ValidationPipe` سراسری با `forbidNonWhitelisted: true` هر
 * پارامترِ اعلام‌نشده را با **۴۰۰** رد می‌کند، پس صفحهٔ `/admin/reviews`
 * (که همیشه `status=pending` می‌فرستد) اصلاً بارگذاری نمی‌شد:
 *
 *   GET /api/admin/barber-reviews?page=1&limit=10&status=pending&search=
 *   → 400 Bad Request: "property status should not exist"
 *
 * هر فیلتر کوئری باید در DTO اعلام شود تا هم اعتبارسنجی واقعی داشته باشیم
 * (مقدار نامعتبر → ۴۰۰ روشن) و هم `forbidNonWhitelisted` محافظت خودش را
 * حفظ کند.
 *
 * `status=all` برای تب «همه» پذیرفته می‌شود و در کنترلر به «بدون فیلتر»
 * تبدیل می‌شود؛ `null` هم برای وقتی است که پارامتر کلاً نیامده باشد.
 */
export class AdminBarberReviewQueryDto extends QueryDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsIn(STATUS_VALUES, {
    message: `وضعیت باید یکی از ${STATUS_VALUES.join(' | ')} باشد`,
  })
  status?: BarberReviewStatus | typeof ADMIN_REVIEW_STATUS_ALL;
}
