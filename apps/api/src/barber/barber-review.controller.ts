import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { QueryDto } from 'src/common/database/query';
import { AuthGuard } from 'src/common/guards/auth.guard';

import { BarberReviewService } from './barber-review.service';
import { CreateBarberReviewDto } from './dto/create-barber-review.dto';

@Controller('barber')
export class BarberReviewController {
  constructor(private readonly reviewService: BarberReviewService) {}

  /**
   * نظرهای خودِ آرایشگر برای دراور داشبورد.
   *
   * ⚠️ ترتیب مسیرها مهم است: این مسیر باید **قبل از** `@Get(':id/reviews')`
   * تعریف شود، وگرنه `:id` مقدار «reviews» را می‌گیرد و درخواست هیچ‌وقت به
   * این متد نمی‌رسد. (تست `barber-reviews-own-route.spec.ts` همین را
   * می‌سنجد.)
   *
   * شناسه از `@Req` می‌آید، نه از مسیر: هیچ `:id`ی از بیرون پذیرفته
   * نمی‌شود، پس با دست‌کاری آدرس نمی‌شود نظر آرایشگر دیگری را خواند.
   */
  @Get('reviews/own')
  @UseGuards(AuthGuard)
  listOwn(@Req() req: any, @Query() query: QueryDto) {
    return this.reviewService.listOwnReviews(req.user.id, query);
  }

  // لیست نظرات تاییدشده یک آرایشگر
  @Get(':id/reviews')
  listApproved(@Param('id') id: string, @Query() query: QueryDto) {
    return this.reviewService.listApprovedForBarber(id, query);
  }

  // نظر من + امکان ثبت نظر برای این آرایشگر
  @Get(':id/reviews/my')
  @UseGuards(AuthGuard)
  getMyReview(@Param('id') id: string, @Req() req: any) {
    return this.reviewService.getMyReviewForBarber(req.user.id, id);
  }

  // ثبت نظر و امتیاز (فقط برای کاربرانی که قبلاً رزرو کرده‌اند)
  @Post(':id/reviews')
  @UseGuards(AuthGuard)
  create(
    @Param('id') id: string,
    @Req() req: any,
    @Body() dto: CreateBarberReviewDto,
  ) {
    return this.reviewService.create(req.user.id, id, dto);
  }
}

@Controller('barber-reviews')
@UseGuards(AuthGuard)
export class MyBarberReviewController {
  constructor(private readonly reviewService: BarberReviewService) {}

  // همه نظرات ثبت‌شده توسط کاربر جاری
  @Get('my')
  listMyReviews(@Req() req: any) {
    return this.reviewService.listMyReviews(req.user.id);
  }
}
