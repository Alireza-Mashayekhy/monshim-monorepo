import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/enum/role.enum';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';

import { BarberReviewService } from './barber-review.service';
import {
  ADMIN_REVIEW_STATUS_ALL,
  AdminBarberReviewQueryDto,
} from './dto/admin-barber-review-query.dto';
import { ModerateBarberReviewDto } from './dto/moderate-barber-review.dto';

@UseGuards(AuthGuard, RolesGuard)
@Roles(Role.Admin)
@Controller('admin/barber-reviews')
export class BarberReviewAdminController {
  constructor(private readonly reviewService: BarberReviewService) {}

  /**
   * لیست نظرات (با فیلتر وضعیت و جستجو).
   *
   * `status` بخشی از DTO است، نه یک `@Query('status')` جدا. قبلاً جدا بود و
   * چون در `QueryDto` اعلام نشده بود، `ValidationPipe` سراسری (با
   * `forbidNonWhitelisted: true`) هر درخواست صفحهٔ ادمین را با ۴۰۰ رد می‌کرد:
   * «property status should not exist». حالا مقدار نامعتبر → ۴۰۰ روشن و
   * مقدار معتبر → فیلتر واقعی.
   */
  @Get()
  findAll(@Query() query: AdminBarberReviewQueryDto) {
    const status =
      query.status === ADMIN_REVIEW_STATUS_ALL ? undefined : query.status;

    return this.reviewService.listForAdmin({
      ...query,
      status,
    });
  }

  // تایید یا رد کردن نظر توسط ادمین
  @Patch(':id')
  moderate(@Param('id') id: string, @Body() dto: ModerateBarberReviewDto) {
    return this.reviewService.moderate(id, dto);
  }
}
