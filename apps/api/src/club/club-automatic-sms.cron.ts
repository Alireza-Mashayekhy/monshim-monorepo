import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { ClubAutomaticSmsService } from './club-automatic-sms.service';

/**
 * اجرای زمان‌بندی‌شدهٔ پیامک‌های خودکار باشگاه (تولد و ترمیم).
 *
 * ⚠️ چرا cron هر ۱۰ دقیقه و نه «دقیقاً ۹:۰۰»؟ چون:
 *  ۱. سرور ممکن است در آن لحظه در حال ری‌استارت باشد؛ cron با فاصله
 *     کوتاه، اجرای جامانده را در اولین فرصت همان روز می‌گیرد.
 *  ۲. منطق «امروز اجرا شده یا نه» در سرویس (`lastBirthdayRunOn`) هر
 *     اجرای تکراری را بی‌اثر می‌کند، پس فاصلهٔ کوتاه هزینه ندارد.
 *  ۳. ساعت ۹ تهران در `ClubAutomaticSmsService` بررسی می‌شود (نه در
 *     عبارت cron) تا با `TZ` سرور مستقل بماند. اگر عبارت cron به ساعت
 *     محلی وابسته بود، روی سرور UTC ساعت ۹ تهران را از دست می‌داد.
 *
 * فراخوانی مستقیم سرویس (نه HTTP) تا همان تراکنش/لاگ مسیر اصلی اجرا شود.
 */
@Injectable()
export class ClubAutomaticSmsCron {
  private readonly logger = new Logger(ClubAutomaticSmsCron.name);
  /** جلوگیری از اجرای هم‌زمانِ دو تیک (اجرای قبلی هنوز تمام نشده). */
  private running = false;

  constructor(private readonly automaticSmsService: ClubAutomaticSmsService) {}

  @Cron(CronExpression.EVERY_10_MINUTES)
  async handle() {
    if (this.running) {
      this.logger.debug(
        'اجرای قبلی پیامک خودکار هنوز تمام نشده؛ این تیک رد شد.',
      );
      return;
    }
    this.running = true;
    try {
      const result = await this.automaticSmsService.processDueAutomaticSms();
      if (result.birthdayRuns || result.winbackRuns) {
        this.logger.log(
          `پیامک خودکار اجرا شد — تولد: ${result.birthdayRuns} سالن، ترمیم: ${result.winbackRuns} سالن`,
        );
      }
    } catch (error) {
      // شکست cron هرگز نباید سرویس را از کار بیندازد.
      this.logger.error(`اجرای پیامک خودکار ناموفق بود: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }
}
