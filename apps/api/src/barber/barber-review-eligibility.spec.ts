import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { BookingStatus } from 'src/booking/entities/booking.entity';

import { BarberReviewService } from './barber-review.service';
import { BarberReviewStatus } from './entities/barber-review.entity';

describe('barber review eligibility', () => {
  const profile = { id: 'profile-1', userId: 11 };
  const review = {
    id: 'review-1',
    barberId: profile.id,
    customerId: 22,
    rating: 5,
    comment: null,
    status: BarberReviewStatus.REJECTED,
    adminNote: 'دلیل رد',
    createdAt: new Date(),
    reviewedAt: new Date(),
  };
  function setup(statuses: BookingStatus[] = [], existing: unknown = null) {
    const profiles = { findOne: jest.fn().mockResolvedValue(profile) };
    const reviews = {
      findOne: jest.fn().mockResolvedValue(existing),
      create: jest.fn(value => value),
      save: jest.fn(async value => ({ ...value, id: 'new-review' })),
    };
    const bookings = {
      count: jest.fn(
        async ({ where }) =>
          statuses.filter(status => where.status.value.includes(status)).length,
      ),
    };
    const bale = {
      notifyReviewPendingApproval: jest.fn().mockResolvedValue(undefined),
    };
    const service = new BarberReviewService(
      reviews as never,
      profiles as never,
      bookings as never,
      bale as never,
    );
    return { service, profiles, reviews, bookings, bale };
  }

  it.each([BookingStatus.PENDING, BookingStatus.CONFIRMED])(
    'reports unfinished booking (%s) and disallows POST',
    async status => {
      const { service, bookings, reviews } = setup([status]);
      expect((await service.getMyReviewForBarber(22, 11)).data).toMatchObject({
        canReview: false,
        myReview: null,
        eligibilityReason: 'BOOKING_NOT_COMPLETED_YET',
      });
      await expect(
        service.create(22, 11, { rating: 5 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(reviews.save).not.toHaveBeenCalled();
      for (const [args] of bookings.count.mock.calls)
        expect(args.where).toMatchObject({
          customerId: 22,
          barberId: profile.id,
        });
    },
  );

  it.each([[[]], [[BookingStatus.CANCELED]], [[BookingStatus.REJECTED]]])(
    'denies bookings that are not completed or active: %p',
    async statuses => {
      const { service } = setup(statuses);
      expect(
        (await service.getMyReviewForBarber(22, 11)).data.eligibilityReason,
      ).toBe('NO_BOOKING');
      await expect(
        service.create(22, 11, { rating: 5 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );

  it('permits completed bookings, saves a pending review and applies salon/customer scoping', async () => {
    const { service, bookings, reviews } = setup([
      BookingStatus.COMPLETED,
      BookingStatus.PENDING,
    ]);
    expect((await service.getMyReviewForBarber(22, 11)).data).toMatchObject({
      canReview: true,
      eligibilityReason: 'ELIGIBLE',
    });
    await service.create(22, 11, { rating: 5, comment: ' خوب ' });
    expect(reviews.create).toHaveBeenCalledWith(
      expect.objectContaining({
        barberId: profile.id,
        customerId: 22,
        status: BarberReviewStatus.PENDING,
        comment: 'خوب',
      }),
    );
    for (const [args] of bookings.count.mock.calls)
      expect(args.where).toMatchObject({
        customerId: 22,
        barberId: profile.id,
      });
  });

  it('reports the existing review including the rejected reason and blocks duplicate POST', async () => {
    const { service, bookings } = setup([BookingStatus.COMPLETED], review);
    const result = await service.getMyReviewForBarber(22, 11);
    expect(result.data).toMatchObject({
      canReview: false,
      eligibilityReason: 'ALREADY_REVIEWED',
      myReview: { status: 'rejected', adminNote: 'دلیل رد' },
    });
    expect(bookings.count).not.toHaveBeenCalled();
    await expect(service.create(22, 11, { rating: 5 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('never allows the owner to review their own profile', async () => {
    const { service, bookings } = setup([BookingStatus.COMPLETED]);
    expect(
      (await service.getMyReviewForBarber(11, 11)).data.eligibilityReason,
    ).toBe('OWN_PROFILE');
    await expect(service.create(11, 11, { rating: 5 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(bookings.count).not.toHaveBeenCalled();
  });
  /**
   * «نظر در انتظار تأیید» باید ادمین را در بله خبردار کند.
   *
   * چرا اینجا؟ چون باگ واقعی همین الگو بود: اعلان در جای درست نبود و
   * درخواست کاربر هیچ‌وقت به ادمین نمی‌رسید. تست باید ثابت کند اعلان
   * از **مسیر واقعی ثبت نظر** (نه فقط از سرویس بله) شلیک می‌شود.
   */
  it('پس از ثبت موفق نظر، اعلان «در انتظار تأیید» برای ادمین ارسال می‌شود', async () => {
    const { service, bale } = setup([BookingStatus.COMPLETED]);

    await service.create(22, profile.id, {
      rating: 5,
      comment: 'عالی بود',
    });

    // فراخوانی `void` است؛ یک میکروتسک صبر می‌کنیم.
    await new Promise(resolve => setImmediate(resolve));

    expect(bale.notifyReviewPendingApproval).toHaveBeenCalledTimes(1);
    expect(bale.notifyReviewPendingApproval).toHaveBeenCalledWith({
      reviewId: 'new-review',
      // روی این entity `barberId` شناسهٔ پروفایل است، نه userId.
      barberProfileId: profile.id,
      customerUserId: 22,
      rating: 5,
      comment: 'عالی بود',
    });
  });

  it('اگر اعلان بله شکست بخورد، ثبت نظر همچنان موفق است', async () => {
    const { service, bale } = setup([BookingStatus.COMPLETED]);
    bale.notifyReviewPendingApproval.mockRejectedValue(new Error('bale down'));

    await expect(
      service.create(22, profile.id, { rating: 4, comment: null } as never),
    ).resolves.toMatchObject({ data: expect.objectContaining({ rating: 4 }) });
  });
});
