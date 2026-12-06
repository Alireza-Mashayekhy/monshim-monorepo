import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/** ردِ کمپین توسط ادمین — یادداشت اختیاری برای نمایش به آرایشگر. */
export class RejectSmsCampaignDto {
  @ApiPropertyOptional({ example: 'متن تبلیغاتی مجاز نیست' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
