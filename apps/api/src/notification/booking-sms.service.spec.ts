import { BookingSmsService } from './booking-sms.service';
import { BARBER_REGISTER_WELCOME_MESSAGE } from './sms-templates';

/**
 * پیامک خوش‌آمد «ثبت‌نام موفق آرایشگر + هدیه‌ها» دیگر با قالب (کد ۴۱۵۸۰۸)
 * ارسال نمی‌شود؛ با متن ثابت و از مسیر `SmsIrService.sendBulk` می‌رود —
 * همان API ارسال گروهی که کمپین‌های باشگاه مشتریان از آن استفاده می‌کنند.
 */
describe('BookingSmsService — پیامک خوش‌آمد ثبت‌نام آرایشگر (bulk)', () => {
  function buildService(smsIrService: unknown) {
    const configService = { get: jest.fn() };

    return new BookingSmsService(smsIrService as any, configService as any);
  }

  it('با sendBulk و متن ثابت ارسال می‌کند؛ sendTemplate (قالب) صدا زده نمی‌شود', async () => {
    const smsIrService = {
      sendBulk: jest
        .fn()
        .mockResolvedValue({ packId: 'pack-1', messageIds: [7], cost: 1 }),
      sendTemplate: jest.fn(),
    };

    await buildService(smsIrService).sendPublicPageFreeTrialToBarber(
      '09121234567',
    );

    expect(smsIrService.sendBulk).toHaveBeenCalledTimes(1);
    expect(smsIrService.sendBulk).toHaveBeenCalledWith({
      messageText: BARBER_REGISTER_WELCOME_MESSAGE,
      mobiles: ['09121234567'],
    });
    expect(smsIrService.sendTemplate).not.toHaveBeenCalled();
  });

  it('خطای سرویس پیامک فقط لاگ می‌شود و پیامک/ثبت‌نام را نمی‌شکند', async () => {
    const smsIrService = {
      sendBulk: jest.fn().mockRejectedValue(new Error('gateway down')),
      sendTemplate: jest.fn(),
    };

    await expect(
      buildService(smsIrService).sendPublicPageFreeTrialToBarber('09121234567'),
    ).resolves.toBeUndefined();
  });

  it('شمارهٔ خالی بدون درخواست به سرویس پیامک رد می‌شود', async () => {
    const smsIrService = { sendBulk: jest.fn(), sendTemplate: jest.fn() };

    await buildService(smsIrService).sendPublicPageFreeTrialToBarber('');

    expect(smsIrService.sendBulk).not.toHaveBeenCalled();
    expect(smsIrService.sendTemplate).not.toHaveBeenCalled();
  });
});
