// src/subscriptions/subscription.controller.ts

import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { Roles } from 'src/common/decorators/roles.decorator';
import { Role } from 'src/common/enum/role.enum';
import { AuthGuard } from 'src/common/guards/auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';

import { UpdateSubscriptionPlanDto } from './dto/update-subscription.dto';
import { SubscriptionService } from './subscription.service';

@UseGuards(AuthGuard, RolesGuard)
@Roles(Role.Admin)
@Controller('admin/subscriptions')
export class SubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get()
  findAll() {
    return this.subscriptionService.findAll();
  }

  /**
   * پلن‌های قابل «هدف‌گیری» در کد تخفیف — هر دو نوع (پیامکی و صفحهٔ
   * اختصاصی).
   *
   * ⚠️ چرا route جدا و نه تغییر `GET /admin/subscriptions`؟ آن مسیر
   * لیست صفحهٔ «اشتراک‌ها»ی ادمین است که فقط پلن‌های پیامکی را نشان
   * می‌دهد؛ اضافه‌کردن پلن‌های صفحهٔ اختصاصی به آن، جدول ویرایش قیمت را
   * با ردیف‌هایی مخلوط می‌کرد که در آن صفحه معنا ندارند.
   *
   * مسیر قبل از `:id` ثبت می‌شود تا با `GET /:id` قاطی نشود.
   */
  @Get('discount-plans')
  findDiscountPlans() {
    return this.subscriptionService.findDiscountPlans();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.subscriptionService.findOne(id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateSubscriptionPlanDto) {
    return this.subscriptionService.update(id, dto);
  }
}
