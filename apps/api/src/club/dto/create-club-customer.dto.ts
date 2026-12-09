import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { IRAN_PHONE_REGEX } from 'src/common/constants/constants';
import { NormalizeMobile } from 'src/common/utils/phone.util';

import { IsClubBirthDate } from './club-birth-date.validator';

export class CreateClubCustomerDto {
  @ApiProperty({ example: 'علی رضایی' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  fullName: string;

  @ApiProperty({ example: '09123456789' })
  @NormalizeMobile()
  @IsString()
  @Matches(IRAN_PHONE_REGEX, { message: 'شماره موبایل معتبر نیست' })
  phone: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  groupId?: string;

  /**
   * تاریخ تولد مشتری (`YYYY-MM-DD`) — مبنای «پیامک تولد».
   *
   * ⚠️ اگر این فیلد در DTO نباشد، `ValidationPipe` با
   * `forbidNonWhitelisted: true` درخواستی را که تاریخ تولد دارد با
   * ۴۰۰ رد می‌کند و آرایشگر هرگز نمی‌تواند مشتری را واجد شرایط
   * پیامک تولد کند.
   */
  @ApiPropertyOptional({ example: '1990-03-21' })
  @IsOptional()
  @IsClubBirthDate()
  birthDate?: string | null;
}
