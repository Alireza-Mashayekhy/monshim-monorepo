import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/enum/role.enum';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';

import { AdminSmsCampaignQueryDto } from './dto/admin-sms-campaign-query.dto';
import { RejectSmsCampaignDto } from './dto/reject-sms-campaign.dto';
import { SmsCampaignService } from './sms-campaign.service';

/**
 * کمپین‌های ارسال گروهی پیامک از نگاه ادمین.
 *
 * **نکتهٔ امنیتی/محصولی:** ارسال واقعی پیامک فقط از همین کنترلر (تأیید
 * ادمین) انجام می‌شود؛ مسیر آرایشگر (`POST /club/campaigns`) صرفاً
 * «در انتظار تأیید» ثبت می‌کند و هیچ درخواستی به سرویس پیامک نمی‌فرستد.
 */
@Controller('admin/sms-campaigns')
@UseGuards(AuthGuard, RolesGuard)
@Roles(Role.Admin)
export class SmsCampaignsAdminController {
  constructor(private readonly smsCampaignService: SmsCampaignService) {}

  @Get()
  list(@Query() query: AdminSmsCampaignQueryDto) {
    return this.smsCampaignService.listAdmin(query);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.smsCampaignService.findOneAdmin(id);
  }

  /** تأیید → ارسال فوری از طریق SMS.ir bulk (سقف ۱۰۰ شماره). */
  @Patch(':id/approve')
  approve(@Param('id') id: string, @Req() req: any) {
    return this.smsCampaignService.approve(id, req.user.id);
  }

  @Patch(':id/reject')
  reject(
    @Param('id') id: string,
    @Req() req: any,
    @Body() dto: RejectSmsCampaignDto,
  ) {
    return this.smsCampaignService.reject(id, req.user.id, dto.note);
  }

  /** تلاش مجدد ارسال‌های ناموفق. */
  @Patch(':id/retry')
  retry(@Param('id') id: string, @Req() req: any) {
    return this.smsCampaignService.retry(id, req.user.id);
  }
}
