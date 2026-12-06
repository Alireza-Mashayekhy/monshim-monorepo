// src/barber/barber.controller.ts
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/enum/role.enum';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';

import { BarberService } from './barber.service';
import { AdminUpdateSlugDto } from './dto/admin-update-slug.dto';
import { BarberManagementQueryDto } from './dto/barber-management-query.dto';
import { BarberQueryDto } from './dto/barber-query.dto';
import { ReviewBarberDto } from './dto/review-barber.dto';
import { SetBarberActiveDto } from './dto/set-barber-active.dto';
import { UpdateBarberDto } from './dto/update-barber.dto';

@UseGuards(AuthGuard, RolesGuard)
@Roles(Role.Admin)
@Controller('admin/barber')
export class BarberAdminController {
  constructor(private readonly barberService: BarberService) {}

  @Get()
  findAll(@Query() query: BarberQueryDto, @Query('cityId') cityId?: number) {
    return this.barberService.findAll(
      query,
      { cityId: cityId || query.cityId || undefined },
      true,
    );
  }

  /**
   * همهٔ آرایشگرها برای مدیریت فعال/غیرفعال‌سازی و حذف.
   *
   * فیلترها: جستجو + صفحه‌بندی (مشترک) + `provinceId`/`cityId` + فیلترهای
   * وضعیتی `display`/`approval` — همه در `findAllForAdminManagement` اعمال
   * می‌شوند و نتیجه همراه با pagination برمی‌گردد.
   */
  @Get('management')
  findAllForManagement(@Query() query: BarberManagementQueryDto) {
    return this.barberService.findAllForAdminManagement(query);
  }

  /**
   * جزئیات پروفایل برای صفحهٔ «تایید آرایشگر».
   * شناسهٔ ورودی همان شناسهٔ برگشتی از لیست آرایشگرهای در انتظار تایید
   * است (User.id)؛ مسیر قبلی (`GET /admin/barber/:id`) uuid پروفایل
   * می‌خواست و برای همین همیشه ۴۰۴ می‌داد. این مسیر جدا اضافه شده تا
   * رفتار `:id` برای بقیهٔ بخش‌ها تغییری نکند.
   */
  @Get(':id/approval')
  findApprovalDetail(@Param('id') id: string) {
    return this.barberService.findApprovalDetail(id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.barberService.findOneByProfileId(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateBarberDto: UpdateBarberDto) {
    return this.barberService.updateByProfileId(id, updateBarberDto);
  }

  @Patch(':id/slug')
  updateSlug(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AdminUpdateSlugDto,
  ) {
    return this.barberService.updateAdminSlug(id, dto.slug);
  }

  @Patch(':id/active')
  setActive(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SetBarberActiveDto,
  ) {
    return this.barberService.setBarberActive(id, dto.isActive);
  }

  /** Separate, explicit account repair; does not make the profile public. */
  @Patch(':id/restore-account')
  restoreAccount(@Param('id', ParseIntPipe) id: number) {
    return this.barberService.restoreBarberAccount(id);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseIntPipe) id: number,
    @Req() req: { user: { id: number } },
  ) {
    return this.barberService.remove(id, req.user.id);
  }

  @Patch(':id/review')
  review(@Param('id') id: string, @Body() dto: ReviewBarberDto) {
    return this.barberService.reviewBarber(id, dto);
  }
}
