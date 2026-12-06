import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';

import { BarberQueryDto } from './barber-query.dto';

/**
 * مقادیر مجاز فیلتر «وضعیت نمایش» در فهرست مدیریت آرایشگرها.
 *
 * `active` یعنی حساب فعال **و** نمایش عمومی روشن — دقیقاً همان مقداری که
 * ستون «وضعیت نمایش» در ردیف جدول نشان می‌دهد (نه صرفاً isPubliclyVisible).
 */
export const MANAGEMENT_DISPLAY_FILTERS = ['active', 'inactive'] as const;
export type ManagementDisplayFilter =
  (typeof MANAGEMENT_DISPLAY_FILTERS)[number];

/** مقادیر مجاز فیلتر «وضعیت پروفایل» (تاییدشده/تاییدنشده). */
export const MANAGEMENT_APPROVAL_FILTERS = ['approved', 'unapproved'] as const;
export type ManagementApprovalFilter =
  (typeof MANAGEMENT_APPROVAL_FILTERS)[number];

/**
 * کوئری فهرست مدیریت آرایشگرها (پنل ادمین).
 *
 * جستجو/صفحه‌بندی/`provinceId`/`cityId` از `BarberQueryDto` ارث می‌برد؛ اینجا
 * فقط فیلترهای وضعیتی مخصوص این فهرست اضافه می‌شوند. هر پارامتر باید اینجا
 * اعلام شود چون `ValidationPipe` سراسری با `forbidNonWhitelisted: true`
 * پارامتر اعلام‌نشده را با کد ۴۰۰ رد می‌کند.
 *
 * رفتار مقدار خالی (`?display=`) مثل `gender` در `BarberQueryDto` است:
 * «فیلتر پاک‌شده» = بدون فیلتر، نه خطای ۴۰۰ — تا دکمهٔ «پاک کردن فیلترها»
 * در UI بتواند پارامتر را خالی بفرستد.
 */
export class BarberManagementQueryDto extends BarberQueryDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsIn(MANAGEMENT_DISPLAY_FILTERS, {
    message: 'مقدار وضعیت نمایش باید active یا inactive باشد',
  })
  display?: ManagementDisplayFilter;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsIn(MANAGEMENT_APPROVAL_FILTERS, {
    message: 'مقدار وضعیت پروفایل باید approved یا unapproved باشد',
  })
  approval?: ManagementApprovalFilter;
}
