import {
  Body,
  Controller,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/enum/role.enum';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';

import type { ClubAutomaticSmsKind } from './automatic-sms.constants';
import { ClubAutomaticSmsService } from './club-automatic-sms.service';
import {
  CreateWinbackSmsDto,
  PreviewWinbackSmsDto,
} from './dto/create-winback-sms.dto';
import { UpdateAutomaticSmsSettingsDto } from './dto/update-automatic-sms-settings.dto';

/**
 * پیامک‌های خودکار باشگاه مشتریان — سمت آرایشگر.
 *
 * مسیرها زیر `/club/automatic-sms` قرار دارند تا با کمپین دستی
 * (`/club/campaigns`) قاطی نشوند و در سواگر هم جدا دیده شوند.
 */
@ApiTags('Club — پیامک خودکار')
@Controller('club/automatic-sms')
@UseGuards(AuthGuard, RolesGuard)
@Roles(Role.Barber, Role.Admin)
export class ClubAutomaticSmsController {
  constructor(private readonly service: ClubAutomaticSmsService) {}

  @Get('settings')
  @ApiOperation({ summary: 'تنظیمات فعلی پیامک تولد و ترمیم' })
  getSettings(@Req() req: any) {
    return this.service.getSettings(req.user.id);
  }

  @Post('settings')
  @ApiOperation({ summary: 'به‌روزرسانی تنظیمات (هر فیلد مستقل)' })
  updateSettings(@Req() req: any, @Body() dto: UpdateAutomaticSmsSettingsDto) {
    return this.service.updateSettings(req.user.id, dto);
  }

  @Get('insights')
  @ApiOperation({
    summary: 'آمار سریع: تولد امروز، واجد شرایط ترمیم، سهمیه',
  })
  getInsights(@Req() req: any) {
    return this.service.getInsights(req.user.id);
  }

  @Get('preview/birthday')
  @ApiOperation({ summary: 'پیش‌نمایش متولدین امروز با متن نهایی' })
  previewBirthday(@Req() req: any) {
    return this.service.previewBirthday(req.user.id);
  }

  @Post('preview/winback')
  @ApiOperation({
    summary: 'پیش‌نمایش ترمیم برای مشتریان انتخاب‌شده (بدون ثبت)',
  })
  previewWinback(@Req() req: any, @Body() dto: PreviewWinbackSmsDto) {
    return this.service.previewWinback(req.user.id, dto);
  }

  @Post('winback')
  @ApiOperation({
    summary: 'ثبت ارسال ترمیم با تاریخ دستی برای مشتریان انتخاب‌شده',
  })
  createWinback(@Req() req: any, @Body() dto: CreateWinbackSmsDto) {
    return this.service.createWinbackCampaign(req.user.id, dto);
  }

  @Get('logs')
  @ApiOperation({ summary: 'آخرین پیامک‌های خودکار ارسال‌شده' })
  listLogs(
    @Req() req: any,
    @Query('kind') kind?: ClubAutomaticSmsKind,
    @Query('limit') limit?: string,
  ) {
    return this.service.listLogs(req.user.id, {
      kind,
      limit: limit ? Number(limit) : undefined,
    });
  }
}
