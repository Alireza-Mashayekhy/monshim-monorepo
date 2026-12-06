import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';
import { QueryDto } from 'src/common/database/query';

import type { SmsCampaignStatus } from '../constants';
import { SMS_CAMPAIGN_STATUSES } from '../constants';

/**
 * فهرست کمپین‌ها برای پنل ادمین: فیلتر وضعیت + صفحه‌بندی مشترک.
 * مقدار خالی (`?status=`) مثل قرارداد فیلترهای دیگر = بدون فیلتر.
 */
export class AdminSmsCampaignQueryDto extends QueryDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' && value.trim() === '' ? undefined : value,
  )
  @IsIn([...SMS_CAMPAIGN_STATUSES], {
    message: 'وضعیت کمپین معتبر نیست',
  })
  status?: SmsCampaignStatus;
}
