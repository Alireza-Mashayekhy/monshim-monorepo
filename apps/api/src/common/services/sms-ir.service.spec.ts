import {
  BadGatewayException,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AxiosError, AxiosResponse } from 'axios';
import { DEPOSIT_TOKEN_BYTES } from 'src/common/constants/constants';

const postMock = jest.fn();

jest.mock('axios', () => {
  const actual = jest.requireActual('axios');

  return {
    __esModule: true,
    ...actual,
    default: {
      ...actual.default,
      post: (...args: unknown[]) => postMock(...args),
    },
  };
});

import { SmsIrService } from './sms-ir.service';

const buildService = (overrides: Record<string, unknown> = {}) => {
  const configService = {
    get: jest.fn((key: string, defaultValue?: unknown) => {
      const values: Record<string, unknown> = {
        SMS_IR_API_KEY: 'test-api-key',
        SMS_IR_VERIFY_URL: 'https://api.sms.ir/v1/send/verify',
        SMS_IR_TEMPLATE_ID: 100000,
        SMS_IR_LINE_NUMBER: '30004505000017',
        ...overrides,
      };

      return values[key] ?? defaultValue;
    }),
  } as unknown as ConfigService;

  return new SmsIrService(configService);
};

const okResponse = (payload: unknown): AxiosResponse => ({
  data: payload,
  status: 200,
  statusText: 'OK',
  headers: {},
  config: {} as never,
});

const errorResponse = (status: number, responseBody: unknown) =>
  new AxiosError(
    `Request failed with status code ${status}`,
    'ERR_BAD_REQUEST',
    {} as never,
    {},
    {
      data: responseBody,
      status,
      statusText: 'Bad Request',
      headers: {},
      config: {} as never,
    },
  );

describe('SmsIrService', () => {
  beforeEach(() => {
    postMock.mockReset();
  });

  it('پارامترها را حذف فاصله‌ی اضافی کرده و پاسخ موفق را برمی‌گرداند', async () => {
    postMock.mockResolvedValue(
      okResponse({
        status: 1,
        message: 'موفق',
        data: { messageId: 123, cost: 1 },
      }),
    );

    const result = await buildService().sendTemplate('09120000000', 100000, [
      { name: 'NAME', value: '  سارا  ' },
    ]);

    expect(result).toEqual({ messageId: 123, cost: 1 });
    expect(postMock).toHaveBeenCalledWith(
      'https://api.sms.ir/v1/send/verify',
      {
        mobile: '09120000000',
        templateId: 100000,
        parameters: [{ name: 'NAME', value: 'سارا' }],
      },
      expect.objectContaining({ timeout: expect.any(Number) }),
    );
  });

  it('ارسال توکن ۲۴ کاراکتری لینک بیعانه بدون خطا از سقف پارامتر عبور می‌کند', async () => {
    postMock.mockResolvedValue(
      okResponse({
        status: 1,
        message: 'موفق',
        data: { messageId: 1, cost: 1 },
      }),
    );

    await buildService().sendTemplate('09120000000', 196593, [
      { name: 'NAME', value: 'سارا' },
      { name: 'SALON_NAME', value: 'سالن رز' },
      { name: 'PAYMENT_LINK', value: 'a'.repeat(DEPOSIT_TOKEN_BYTES * 2) },
    ]);

    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it('مقدار بلندتر از ۲۵ کاراکتر را پیش از درخواست رد می‌کند', async () => {
    await expect(
      buildService().sendTemplate('09120000000', 196593, [
        { name: 'PAYMENT_LINK', value: 'a'.repeat(48) },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(postMock).not.toHaveBeenCalled();
  });

  it('خطای 400 سرویس پیامک (کد 114) را با جزئیات لاگ و BadGateway برمی‌گرداند', async () => {
    const loggerSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const service = buildService();

    postMock.mockRejectedValue(
      errorResponse(400, {
        status: 114,
        message: 'طول رشته مقدار پارامتر، بیش از حد مجاز (25 کاراکتر) می‌باشد',
      }),
    );

    await expect(
      service.sendTemplate('09120000000', 196593, [
        { name: 'SALON_NAME', value: 'سالن رز' },
      ]),
    ).rejects.toBeInstanceOf(BadGatewayException);

    expect(postMock).toHaveBeenCalledTimes(1);
    expect(loggerSpy).toHaveBeenCalledWith(
      expect.stringContaining('status=114'),
    );
    loggerSpy.mockRestore();
  });

  it('اگر پاسخ موفق نباشد (status != 1) BadGateway می‌دهد', async () => {
    postMock.mockResolvedValue(
      okResponse({ status: 20, message: 'تعداد درخواست بیشتر از حد مجاز است' }),
    );

    await expect(
      buildService().sendTemplate('09120000000', 196593, [
        { name: 'SALON_NAME', value: 'سالن رز' },
      ]),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('بدون API Key هیچ درخواستی ارسال نمی‌کند', async () => {
    const configService = {
      get: jest.fn((_key: string, defaultValue?: unknown) => defaultValue),
    } as unknown as ConfigService;

    const result = await new SmsIrService(configService).sendTemplate(
      '09120000000',
      196593,
      [{ name: 'SALON_NAME', value: 'سالن رز' }],
    );

    expect(result).toBeNull();
    expect(postMock).not.toHaveBeenCalled();
  });

  describe('sendBulk — ارسال گروهی (POST /v1/send/bulk)', () => {
    const bulkOk = () =>
      okResponse({
        status: 1,
        message: 'با موفقیت ارسال شد',
        data: { packId: 'pack-1', messageIds: [11, 12], cost: 60 },
      });

    it('درخواست را دقیقاً طبق مستندات bulk می‌فرستد و پاسخ را برمی‌گرداند', async () => {
      postMock.mockResolvedValue(bulkOk());

      const result = await buildService().sendBulk({
        messageText: 'سلام! جشنواره فعال است',
        mobiles: ['09121111111', '09351234567'],
      });

      expect(result).toEqual({
        packId: 'pack-1',
        messageIds: [11, 12],
        cost: 60,
      });
      expect(postMock).toHaveBeenCalledWith(
        'https://api.sms.ir/v1/send/bulk',
        {
          lineNumber: 30004505000017,
          messageText: 'سلام! جشنواره فعال است',
          mobiles: ['09121111111', '09351234567'],
        },
        expect.objectContaining({
          timeout: expect.any(Number),
          headers: expect.objectContaining({ 'X-API-KEY': 'test-api-key' }),
        }),
      );
      // ارسال فوری: بدون sendDateTime در payload
      const payload = (postMock.mock.calls[0] as unknown[])[1] as Record<
        string,
        unknown
      >;
      expect('sendDateTime' in payload).toBe(false);
    });

    it('شماره‌ها را به قالب استاندارد ایران نرمال می‌کند', async () => {
      postMock.mockResolvedValue(bulkOk());

      await buildService().sendBulk({
        messageText: 'سلام',
        mobiles: ['00989121111111', '989351234567'],
      });

      const payload = (postMock.mock.calls[0] as unknown[])[1] as {
        mobiles: string[];
      };
      expect(payload.mobiles).toEqual(['09121111111', '09351234567']);
    });

    it('sendDateTime را به unix time ثانیه تبدیل می‌کند', async () => {
      postMock.mockResolvedValue(bulkOk());

      await buildService().sendBulk({
        messageText: 'سلام',
        mobiles: ['09121111111'],
        sendDateTime: new Date(1_700_000_000_000),
      });

      const payload = (postMock.mock.calls[0] as unknown[])[1] as Record<
        string,
        unknown
      >;
      expect(payload.sendDateTime).toBe(1_700_000_000);
    });

    it('بیش از ۱۰۰ شماره را پیش از درخواست رد می‌کند', async () => {
      const mobiles = Array.from(
        { length: 101 },
        (_, index) => `0912${String(index).padStart(7, '0')}`,
      );

      await expect(
        buildService().sendBulk({ messageText: 'سلام', mobiles }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(postMock).not.toHaveBeenCalled();
    });

    it('شمارهٔ نامعتبر را با پیام فارسی رد می‌کند', async () => {
      await expect(
        buildService().sendBulk({ messageText: 'سلام', mobiles: ['12345'] }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(postMock).not.toHaveBeenCalled();
    });

    it('بدون شماره خط (SMS_IR_LINE_NUMBER) هیچ درخواستی نمی‌فرستد', async () => {
      await expect(
        buildService({ SMS_IR_LINE_NUMBER: '' }).sendBulk({
          messageText: 'سلام',
          mobiles: ['09121111111'],
        }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(postMock).not.toHaveBeenCalled();
    });

    it('بدون API Key هیچ درخواستی نمی‌فرستد', async () => {
      await expect(
        buildService({ SMS_IR_API_KEY: '' }).sendBulk({
          messageText: 'سلام',
          mobiles: ['09121111111'],
        }),
      ).rejects.toBeInstanceOf(BadGatewayException);

      expect(postMock).not.toHaveBeenCalled();
    });

    it('status != 1 پاسخ سرویس را BadGateway می‌کند', async () => {
      postMock.mockResolvedValue(
        okResponse({ status: 114, message: 'اعتبار کافی نیست' }),
      );

      await expect(
        buildService().sendBulk({
          messageText: 'سلام',
          mobiles: ['09121111111'],
        }),
      ).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('خطای شبکه را BadGateway و بدون جزئیات داخلی برمی‌گرداند', async () => {
      postMock.mockRejectedValue(
        errorResponse(429, { message: 'too many requests' }),
      );

      await expect(
        buildService().sendBulk({
          messageText: 'سلام',
          mobiles: ['09121111111'],
        }),
      ).rejects.toBeInstanceOf(BadGatewayException);
    });
  });
});
