// Isolated fake API for browser tests. No real credentials or databases.
import http from 'node:http';

const port = 43101;
let options = {};
let events = [];
/** کمپین‌های ارسال گروهی پیامک — state بین درخواست‌ها. */
let campaigns = [];
/**
 * تنظیمات پیامک خودکار (تولد/ترمیم). مثل بک‌اند واقعی با پیش‌فرض‌های
 * معنی‌دار شروع می‌شود تا UI بدون «ردیف ذخیره‌شده» هم قابل تست باشد.
 */
const defaultAutomaticSmsSettings = () => ({
  birthdayEnabled: false,
  birthdayMessage: '{{customerName}} عزیز، تولدت مبارک!',
  birthdayPlaceholders: ['customerName', 'salonName'],
  winbackEnabled: false,
  winbackMessage: '{{customerName}} عزیز، دلمان تنگ شده',
  winbackDayOfMonth: 1,
  winbackMinDays: 60,
  dailyCap: 100,
  sendHour: 9,
  lastBirthdayRunOn: null,
  lastWinbackRunOn: null,
});
let automaticSmsSettings = defaultAutomaticSmsSettings();

/**
 * نظرات نمونهٔ پنل ادمین — هر وضعیت یکی، تا تب‌ها و عملیات تایید/رد
 * واقعاً قابل سنجش باشند. `options.adminReviews` می‌تواند جایگزینش شود.
 */
const defaultAdminReviews = () => [
  {
    id: 'review-pending',
    rating: 5,
    comment: 'سالن تمیز و آرایشگر خوش‌برخورد بود.',
    status: 'pending',
    adminNote: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    customer: { id: 11, fullName: 'مریم احمدی' },
    barber: { id: 'barber-73', userId: 73, salonName: 'سالن نمونه' },
  },
  {
    id: 'review-approved',
    rating: 4,
    comment: 'کارش حرف نداشت.',
    status: 'approved',
    adminNote: null,
    createdAt: '2026-11-20T10:00:00.000Z',
    customer: { id: 12, fullName: 'علی رضایی' },
    barber: { id: 'barber-73', userId: 73, salonName: 'سالن نمونه' },
  },
  {
    id: 'review-rejected',
    rating: 1,
    comment: 'نظر توهین‌آمیز برای تست',
    status: 'rejected',
    adminNote: 'محتوای نامناسب',
    createdAt: '2026-11-10T10:00:00.000Z',
    customer: { id: 13, fullName: 'کاربر آزمایشی' },
    barber: { id: 'barber-73', userId: 73, salonName: 'سالن نمونه' },
  },
];

/**
 * پلن‌هایی که یک کد تخفیف می‌تواند به آن‌ها محدود شود — هر دو نوع، چون
 * کد تخفیف هم اشتراک پیامکی و هم صفحهٔ اختصاصی را پوشش می‌دهد.
 *
 * قیمت‌ها عمداً همان قیمت‌های واقعی seed هستند تا «مخصوص پلن ۵۹ تومانی»
 * در تست خوانا باشد.
 */
const discountTargetPlans = [
  {
    id: '11111111-aaaa-4aaa-8aaa-111111111111',
    name: 'پلن آغاز',
    planKey: 'starter',
    planType: 'sms',
    price: 59000,
    smsCount: 100,
    durationDays: 30,
  },
  {
    id: '22222222-aaaa-4aaa-8aaa-222222222222',
    name: 'پلن پایه',
    planKey: 'basic',
    planType: 'sms',
    price: 169000,
    smsCount: 300,
    durationDays: 30,
  },
  {
    id: '33333333-aaaa-4aaa-8aaa-333333333333',
    name: 'پروفایل اختصاصی یک‌ماهه',
    planKey: 'public_page_monthly',
    planType: 'public_page',
    price: 99000,
    smsCount: 0,
    durationDays: 30,
  },
];

const user = () => ({
  id: 42,
  fullName: 'کاربر آزمایشی',
  phone: '09121234567',
  roles: options.roles ?? ['user', 'barber'],
  isActive: true,
  gender: 'male',
  birthDate: '1990-01-01',
  cityId: options.homeCityRelationOnly ? null : options.homeCityId ?? null,
  provinceId: options.homeCityId ? 1 : null,
  city: options.homeCityId
    ? { id: options.homeCityId, name: 'تهران', provinceId: 1 }
    : null,
  province: options.homeCityId ? { id: 1, name: 'تهران' } : null,
});

function send(res, status, data, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(
    JSON.stringify({
      status,
      message: status < 400 ? 'success' : 'stub error',
      data,
    }),
  );
}

function readBody(req) {
  return new Promise(resolve => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const barber = {
  id: 73,
  userId: 73,
  slug: 'salon-test',
  salonName: 'سالن آزمایشی',
  fullName: 'آرایشگر نمونه',
  image: '/uploads/booking-test.png',
  profileImage: '/uploads/booking-test.png',
  activityType: 'both',
  address: 'تهران، خیابان نمونه',
  bio: 'سالن آزمایشی برای آزمون رزرو',
  rating: 0,
  reviewCount: 0,
  services: [
    { id: 'service-1', name: 'کوتاهی مو', price: 150000, durationMinutes: 30 },
  ],
  portfolio: ['/uploads/booking-test.png'],
  city: null,
  province: null,
  publicPage: {
    isActive: true,
    reason: 'PACKAGE',
    slug: 'salon-test',
    url: '/provider/salon-test',
  },
};

const issuedCookies = [
  'access_token=valid; Max-Age=21600; Path=/; HttpOnly; SameSite=Lax',
  'refresh_token=valid; Max-Age=2592000; Path=/; HttpOnly; SameSite=Lax',
];
const clearedCookies = [
  'access_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
  'refresh_token=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
];

http
  .createServer(async (req, res) => {
    if (req.headers.origin) {
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      return res.end();
    }
    const path = new URL(req.url, `http://127.0.0.1:${port}`).pathname;
    if (path === '/__test/health') return send(res, 200, {});
    if (path === '/__test/reset') {
      options = {};
      events = [];
      // نظرات نمونه هم هر بار از نو ساخته می‌شوند تا تایید/ردِ تست قبلی روی
      // تست بعدی اثر نگذارد.
      options.adminReviews = defaultAdminReviews();
      campaigns = [];
      automaticSmsSettings = defaultAutomaticSmsSettings();
      return send(res, 200, {});
    }
    if (path === '/__test/config') {
      options = { ...options, ...(await readBody(req)) };
      if (Array.isArray(options.seedCampaigns)) {
        campaigns = options.seedCampaigns;
      }
      return send(res, 200, options);
    }
    if (path === '/__test/events') return send(res, 200, events);
    if (path === '/uploads/booking-test.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      return res.end(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWMQ3L1KcPcqBggFACaSBdmxCF3yAAAAAElFTkSuQmCC',
          'base64',
        ),
      );
    }

    const cookies = Object.fromEntries(
      (req.headers.cookie ?? '').split(';').map(part => {
        const separator = part.indexOf('=');
        return separator < 0
          ? ['', '']
          : [
              part.slice(0, separator).trim(),
              decodeURIComponent(part.slice(separator + 1).trim()),
            ];
      }),
    );
    events.push({ path, cookies: { ...cookies }, phase: 'start' });

    if (options.cityScenario) {
      if (path === '/api/locations/provinces') {
        return send(res, 200, [{ id: 1, name: 'تهران' }]);
      }
      if (path === '/api/locations/provinces/1/cities') {
        return send(res, 200, [{ id: 12, name: 'تهران', provinceId: 1 }]);
      }
      if (path === '/api/users/me' && req.method === 'PATCH') {
        const body = await readBody(req);
        events.push({ path, phase: 'body', body });
        options.homeCityId = body.cityId;
        return send(res, 200, user());
      }
      if (path === '/api/barber') {
        const query = Object.fromEntries(
          new URL(req.url, `http://127.0.0.1:${port}`).searchParams,
        );
        events.push({ path, phase: 'query', query });
        return send(
          res,
          200,
          options.homeEmpty ? [] : [{ id: 73, salonName: 'سالن شهر' }],
        );
      }
    }

    if (options.reviewScenario) {
      if (path === '/api/barber/73/reviews/my') {
        if (cookies.access_token !== 'valid') return send(res, 401, null);
        const myReview = options.myReview ?? null;
        const reason = myReview ? 'ALREADY_REVIEWED' : options.reviewReason ?? 'NO_BOOKING';
        return send(res, 200, { myReview, canReview: reason === 'ELIGIBLE', eligibilityReason: reason });
      }
      if (path === '/api/barber/73/reviews' && req.method === 'POST') {
        const body = await readBody(req);
        events.push({ path, phase: 'body', body });
        if (cookies.access_token !== 'valid' || options.reviewReason !== 'ELIGIBLE' || options.myReview) return send(res, 403, null);
        options.myReview = { id: 'review-1', barberId: 'profile-73', rating: body.rating, comment: body.comment ?? null, status: 'pending', createdAt: new Date().toISOString() };
        return send(res, 201, options.myReview);
      }
    }

    if (path === '/api/auth/me') {
      const status =
        options.meStatus ?? (cookies.access_token === 'valid' ? 200 : 401);
      return send(res, status, status === 200 ? user() : null);
    }
    if (path === '/api/auth/refresh') {
      if (options.refreshDelayMs) {
        await new Promise(resolve =>
          setTimeout(resolve, options.refreshDelayMs),
        );
      }
      events.push({ path, phase: 'end' });
      const status =
        options.refreshStatus ??
        (cookies.refresh_token === 'valid' ? 201 : 401);
      return send(
        res,
        status,
        {},
        status === 201 ? { 'Set-Cookie': issuedCookies } : {},
      );
    }
    if (path === '/api/auth/send-otp') {
      await readBody(req);
      if (options.sendOtpStatus) return send(res, options.sendOtpStatus, null);
      return send(res, 201, { newUser: !!options.otpNewUser });
    }
    if (path === '/api/auth/login') {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      if (options.otpLoginStatus)
        return send(res, options.otpLoginStatus, null);
      if (options.otpNewUser) {
        return send(res, 201, { newUser: true, phone: body.phone });
      }
      return send(
        res,
        201,
        { newUser: false },
        { 'Set-Cookie': issuedCookies },
      );
    }
    if (path === '/api/auth/login-with-password') {
      await readBody(req);
      return send(
        res,
        201,
        { newUser: false },
        { 'Set-Cookie': issuedCookies },
      );
    }
    if (path === '/api/auth/sign-up') {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      if (options.signUpStatus) {
        if (options.signUpStatus === 409 && options.conflictBecomesExisting)
          options.otpNewUser = false;
        return send(res, options.signUpStatus, null);
      }
      if (!body.phone || !body.code || !body.fullName || !body.gender) {
        return send(res, 400, null);
      }
      options.otpNewUser = false;
      return send(res, 201, {}, { 'Set-Cookie': issuedCookies });
    }
    if (path === '/api/auth/logout') {
      return send(res, 201, {}, { 'Set-Cookie': clearedCookies });
    }
    if (path === '/api/admin/barber/73/slug' && req.method === 'PATCH') {
      const body = await readBody(req);
      const previousSlug = options.managementSlug === null ? null : (options.managementSlug ?? barber.slug);
      options.managementSlug = body.slug;
      events.push({ path, phase: 'body', body });
      return send(res, 200, { userId: 73, slug: body.slug, previousSlug });
    }
    // لوکیشن عمومی برای فیلترهای استان/شهر در پنل ادمین (و مودال انتخاب شهر).
    // مسیرهای cityScenario زودتر پاس می‌دهند و رفتار سناریوهای قبلی دست‌نخورده می‌ماند.
    if (path === '/api/locations/provinces') {
      return send(res, 200, [
        { id: 1, name: 'تهران' },
        { id: 2, name: 'اصفهان' },
      ]);
    }
    if (path === '/api/locations/provinces/1/cities') {
      return send(res, 200, [{ id: 12, name: 'تهران', provinceId: 1 }]);
    }
    if (path === '/api/locations/provinces/2/cities') {
      return send(res, 200, [{ id: 31, name: 'اصفهان', provinceId: 2 }]);
    }
    if (path === '/api/admin/barber/management') {
      const accountActive = options.managementAccountActive ?? true;
      const visible = options.managementVisible ?? true;
      // ثبت پارامترهای کوئری تا تست‌ها بتوانند فیلترهای ارسال‌شده از UI را ببینند.
      events.push({
        path,
        phase: 'query',
        query: Object.fromEntries(
          new URL(req.url, `http://127.0.0.1:${port}`).searchParams,
        ),
      });
      return send(res, 200, [
        {
          id: 73,
          fullName: barber.fullName,
          phone: '09120000073',
          salonName: barber.salonName,
          // استان و شهر جدا — ادمین هر دو ستون را در یک ردیف می‌بیند.
          provinceName: 'تهران',
          cityName: 'تهران',
          isApproved: options.managementApproved ?? true,
          isActive: accountActive && visible,
          isAccountActive: accountActive,
          isAdminAccount: options.managementAdminAccount ?? false,
          slug: options.managementSlug === null ? null : (options.managementSlug ?? barber.slug),
          barberProfileId: 'profile-73',
          publicUrl: options.managementSlug === null ? null : `http://127.0.0.1:43100/provider/${options.managementSlug ?? barber.slug}`,
          publicPageSubscription: options.managementSubscriptionActive ? { display: 'active', isFreeTrial: true, startDate: '2025-01-01', endDate: '2030-01-01' } : null,
          publicPageAvailability: options.managementSlug === null ? { status: 'NOT_SETUP', reason: 'NO_SLUG' } : { status: options.managementPageStatus ?? 'ACTIVE', reason: options.managementPageReason ?? null },
        },
      ]);
    }
    if (path === '/api/admin/barber/73/active' && req.method === 'PATCH') {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      if (body.isActive && options.managementAccountActive === false) {
        return send(res, 409, null);
      }
      options.managementVisible = body.isActive === true;
      return send(res, 200, { id: 73, isActive: options.managementVisible });
    }
    if (
      path === '/api/admin/barber/73/restore-account' &&
      req.method === 'PATCH'
    ) {
      events.push({ path, phase: 'body', body: await readBody(req) });
      if (options.managementAccountActive === false) {
        options.managementAccountActive = true;
        options.managementVisible = false;
      }
      return send(res, 200, {
        id: 73,
        isAccountActive: true,
        isActive: options.managementVisible ?? true,
      });
    }
    if (
      path === '/api/public-page/barber/salon-test' ||
      path === '/api/barber/73'
    ) {
      return send(res, 200, options.reviewScenario ? { ...barber, rating: 5, reviewCount: 1 } : barber);
    }
    /*
     * نظرهای خودِ آرایشگر برای دراور داشبورد.
     *
     * سناریو از `ownReviews` خوانده می‌شود تا تست بتواند حالت‌های «چند
     * نظره»، «صفر نظر» و «خطا» را بسازد. صفحه‌بندی هم واقعی است تا
     * دکمه‌های بعدی/قبلی با دادهٔ واقعی آزموده شوند.
     */
    if (path === '/api/barber/reviews/own' && req.method === 'GET') {
      const query = Object.fromEntries(
        new URL(req.url, `http://127.0.0.1:${port}`).searchParams,
      );
      events.push({ path, phase: 'query', query });

      if (options.ownReviewsStatus) {
        return send(res, options.ownReviewsStatus, {
          message: 'stub error',
        });
      }

      const all = options.ownReviews ?? [
        {
          id: 'own-r1',
          rating: 5,
          comment: 'خیلی راضی بودم، دقت و برخورد عالی.',
          createdAt: '2026-02-01T10:00:00Z',
          customer: { id: 22, fullName: 'سارا کریمی' },
        },
        {
          id: 'own-r2',
          rating: 3,
          comment: null,
          createdAt: '2026-01-20T10:00:00Z',
          customer: { id: 23, fullName: 'مریم احمدی' },
        },
        {
          id: 'own-r3',
          rating: 4,
          comment: 'قیمت مناسب بود.',
          createdAt: '2026-01-05T10:00:00Z',
          // نام خالی → رابط کاربری باید «مشتری» نشان دهد، نه «کاربر منشیم».
          customer: { id: 24, fullName: '' },
        },
      ];

      const limit = Number(query.limit ?? 10);
      const page = Number(query.page ?? 1);
      const start = (page - 1) * limit;

      return send(res, 200, {
        data: all.slice(start, start + limit),
        pagination: {
          page,
          limit,
          total: all.length,
          totalPages: Math.max(1, Math.ceil(all.length / limit)),
        },
      });
    }

    if (path === '/api/barber/73/reviews') {
      if (options.reviewScenario) {
        /*
         * `customer.fullName` عمداً یک **نام واقعی** است، نه «کاربر منشیم».
         * رابط کاربری باید همین نام را نشان دهد (خواستهٔ کاربر)؛ اگر
         * روزی دوباره برچسب ثابت برگردد، تست e2e می‌شکند.
         *
         * `reviewAuthorName` از تنظیمات تست قابل تغییر است تا حالتِ نام
         * خالی/جانشین هم آزموده شود.
         */
        const authorName =
          options.reviewAuthorName ?? 'سارا کریمی';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            status: 200,
            data: [
              {
                id: 'approved-review',
                rating: 5,
                comment: 'نظر تایید شده مشتری',
                status: 'approved',
                createdAt: '2025-01-01T00:00:00Z',
                customer: authorName
                  ? { id: 22, fullName: authorName }
                  : undefined,
              },
            ],
            pagination: { page: 1, limit: 10, total: 1, totalPages: 1 },
          }),
        );
      }
      return send(res, 200, []);
    }
    if (path === '/api/barber/profile/me') {
      return send(res, 200, {
        ...user(),
        salonName: 'سالن نمونه',
        isApproved: true,
        isPubliclyVisible: options.profileVisible ?? true,
      });
    }
    if (path === '/api/public-page/me') {
      return send(res, 200, {
        isActive: true,
        isApproved: true,
        isPubliclyVisible: options.profileVisible ?? true,
        slug: 'salon-test',
        isSlugLocked: true,
        publicUrl: '/provider/salon-test',
        paidBookingsCount: 10,
        requiredPaidBookings: 300,
        packagePriceTomans: 773000,
        hasReferralDiscount: false,
        reason: 'PACKAGE',
      });
    }
    if (path === '/api/wallet/balance') return send(res, 200, { balance: 0 });

    /**
     * نوبت‌های آرایشگر — برای بدج «در انتظار تایید» در منو/تب/کارت خلاصه.
     * تعداد از `pendingBookingCount` خوانده می‌شود تا تست بتواند عدد دلخواه
     * را بگذارد؛ پیش‌فرض صفر است تا بقیهٔ تست‌ها دست‌نخورده بمانند.
     */
    if (path === '/api/bookings/barber/my') {
      const query = new URL(req.url, `http://127.0.0.1:${port}`).searchParams;
      const status = query.get('status');
      const count =
        status === 'pending' ? (options.pendingBookingCount ?? 0) : 0;
      const bookings = Array.from({ length: count }).map((_, index) => ({
        id: `pending-booking-${index + 1}`,
        status: 'pending',
        date: '2026-12-10',
        time: '10:00',
        customer: { id: 100 + index, fullName: `مشتری ${index + 1}` },
        service: { id: 'service-1', name: 'کوتاهی مو', price: 150000 },
      }));
      return send(res, 200, {
        data: bookings,
        pagination: {
          page: 1,
          limit: 100,
          total: bookings.length,
          totalPages: 1,
        },
      });
    }

    // ── فرم «ثبت نوبت دستی» داشبورد (تست viewport/کیبورد موبایل) ──
    if (path === '/api/services/my-services') {
      return send(res, 200, [
        {
          id: 'service-1',
          name: 'کوتاهی مو',
          price: 150000,
          depositPrice: 0,
          durationMinutes: 30,
        },
      ]);
    }
    if (path === '/api/barber/profile/work-hours') {
      return send(res, 200, [
        { id: 'wh-1', dayOfWeek: 1, startAt: '09:00', endAt: '18:00' },
      ]);
    }
    if (path === '/api/bookings/available-slots') {
      return send(res, 200, { slots: ['09:00', '09:30', '10:00'] });
    }
    if (path === '/api/user-subscriptions/current') {
      // `seedSubscription` فقط برای تست‌هایی که شرط سهمیهٔ ارسال گروهی را
      // می‌سنجند ست می‌شود؛ بقیه مثل قبل null می‌بینند.
      return send(res, 200, options.seedSubscription ?? null);
    }
    if (path === '/api/club/customers' && req.method === 'POST') {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      return send(res, 201, {
        id: 'cust-new-1',
        fullName: body.fullName,
        phone: body.phone,
      });
    }
    if (path === '/api/bookings/manual' && req.method === 'POST') {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      return send(res, 201, { id: 'booking-new-1' });
    }

    /**
     * نظرات برای بررسی در پنل ادمین (`/admin/reviews`).
     *
     * این مسیر عمداً «سخت‌گیر» است: `status` را فقط از مقادیر مجاز می‌پذیرد و
     * در غیر این صورت ۴۰۰ برمی‌گرداند — دقیقاً مثل `ValidationPipe` واقعی که
     * با `forbidNonWhitelisted` کار می‌کند. هدف این است که رگرسیون «۴۰۰ روی
     * لیست نظرات» در e2e هم دیده شود، نه فقط در تست‌های HTTP بک‌اند.
     */
    if (path === '/api/admin/barber-reviews') {
      const query = new URL(req.url, `http://127.0.0.1:${port}`).searchParams;
      const status = query.get('status');
      events.push({
        path,
        phase: 'query',
        query: Object.fromEntries(query),
      });

      if (
        status !== null &&
        !['pending', 'approved', 'rejected', 'all'].includes(status)
      ) {
        return send(res, 400, {
          message: ['property status should not exist'],
        });
      }

      const seed = options.adminReviews ?? defaultAdminReviews();
      const filtered =
        status && status !== 'all'
          ? seed.filter(review => review.status === status)
          : seed;

      return send(res, 200, {
        data: filtered,
        pagination: {
          page: Number(query.get('page') ?? 1),
          limit: Number(query.get('limit') ?? 10),
          total: filtered.length,
          totalPages: 1,
        },
      });
    }

    const moderateMatch = path.match(/^\/api\/admin\/barber-reviews\/([^/]+)$/);
    if (moderateMatch && req.method === 'PATCH') {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });

      if (!['approved', 'rejected'].includes(body?.status)) {
        return send(res, 400, {
          message: ['status must be one of the following values: approved, rejected'],
        });
      }

      options.moderatedReviews = [
        ...(options.moderatedReviews ?? []),
        { id: moderateMatch[1], ...body },
      ];

      // ردیف واقعی هم به‌روز می‌شود تا لیست بعد از invalidate همان وضعیت
      // جدید را نشان دهد (نه وضعیت کهنه).
      const seeded = options.adminReviews ?? defaultAdminReviews();
      const target = seeded.find(review => review.id === moderateMatch[1]);
      if (target) target.status = body.status;

      // شکل پاسخ با `ResponseInterceptor` واقعی یکی است:
      // `{ status, message, data }` — پیام موفقیت در `message` می‌نشیند.
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          status: 200,
          message:
            body.status === 'approved'
              ? 'نظر با موفقیت تایید شد'
              : 'نظر رد شد',
          data: target ?? { id: moderateMatch[1], status: body.status },
        }),
      );
    }

    // ── ارسال گروهی پیامک باشگاه مشتریان (کمپین) ──
    /*
     * گروه‌های باشگاه — همان‌هایی که آرایشگر در «باشگاه مشتریان» می‌سازد.
     * `customersCount` عمداً با واقعیت لیست هم‌خوان است، چون رابط کاربری
     * گروه خالی را غیرقابل‌انتخاب نشان می‌دهد و بر همان شمارنده تکیه می‌کند.
     */
    const GROUP_LOYAL = 'g-1111-4111-8111-loyal';
    const GROUP_NEW = 'g-2222-4222-8222-new';
    const GROUP_EMPTY = 'g-3333-4333-8333-empty';
    // گروه بزرگ‌تر از سقف ۱۰۰ — برای تست هشدار «جا نشد».
    const GROUP_BIG = 'g-4444-4444-8444-big';

    const clubGroups = [
      { id: GROUP_LOYAL, name: 'مشتریان وفادار', customersCount: 3, isDefault: true },
      { id: GROUP_NEW, name: 'تازه‌واردها', customersCount: 2, isDefault: false },
      { id: GROUP_EMPTY, name: 'گروه بدون عضو', customersCount: 0, isDefault: false },
      { id: GROUP_BIG, name: 'گروه بزرگ', customersCount: 150, isDefault: false },
    ];

    /*
     * ۱۵۰ عضو مصنوعی برای گروه بزرگ. عمداً `customersCount` سرور (۱۵۰) با
     * تعداد واقعی لیست هم‌خوان است تا تستِ هشدار «جا نشد» هم شمارنده‌ها را
     * بیازماید و هم رفتار صفحه‌بندی را.
     */
    const bigGroupMembers = Array.from({ length: 150 }, (_, index) => {
      const serial = String(index + 1).padStart(4, '0');
      return {
        id: `big-0000-4000-8000-${serial}`,
        fullName: `عضو شماره ${index + 1}`,
        phone: `0912000${serial}`,
        groupId: GROUP_BIG,
      };
    });

    const baseClubCustomers = [
      { id: '11111111-1111-4111-8111-111111111111', fullName: 'علی رضایی', phone: '09121111111', groupId: GROUP_LOYAL },
      { id: '22222222-2222-4222-8222-222222222222', fullName: 'مریم احمدی', phone: '09352222222', groupId: GROUP_LOYAL },
      { id: '33333333-3333-4333-8333-333333333333', fullName: 'سارا کریمی', phone: '09193333333', groupId: GROUP_LOYAL },
      { id: '44444444-4444-4444-8444-444444444444', fullName: 'رضا مرادی', phone: '09104444444', groupId: GROUP_NEW },
      { id: '55555555-5555-4555-8555-555555555555', fullName: 'نگار شریفی', phone: '09375555555', groupId: GROUP_NEW },
    ];

    const clubCustomers = [...baseClubCustomers, ...bigGroupMembers];

    if (path === '/api/club/groups' && req.method === 'GET') {
      return send(res, 200, clubGroups);
    }

    // ── پلن‌های قابل هدف‌گیری در کد تخفیف (پنل ادمین) ──
    if (
      path === '/api/admin/subscriptions/discount-plans' &&
      req.method === 'GET'
    ) {
      return send(res, 200, discountTargetPlans);
    }

    if (path === '/api/club/customers' && req.method === 'GET') {
      const query = Object.fromEntries(
        new URL(req.url, `http://127.0.0.1:${port}`).searchParams,
      );
      events.push({ path, phase: 'query', query });
      const search = (query.search ?? '').trim();
      const groupId = query.groupId ?? '';

      /*
       * فیلتر گروه و جستجو با هم اعمال می‌شوند — دقیقاً مثل بک‌اند واقعی
       * (`ClubService.listCustomers` هم `groupId` و هم `search` را می‌زند).
       * اگر یکی را جا می‌گذاشتیم، تستِ «انتخاب گروه» با فیلتری که واقعاً
       * اعمال نمی‌شود سبز می‌شد — یعنی تست بی‌ارزش.
       */
      let filtered = clubCustomers;
      if (groupId) {
        filtered = filtered.filter(customer => customer.groupId === groupId);
      }
      if (search) {
        filtered = filtered.filter(
          customer =>
            customer.fullName.includes(search) ||
            customer.phone.includes(search),
        );
      }
      const limit = Number(query.limit ?? 10);
      const page = Number(query.page ?? 1);
      /*
       * برش صفحه مثل بک‌اند واقعی (`getPagination` + `skip/take`).
       * برای گروه ۱۵۰ نفره، ۱۰۰ رکورد در پاسخ می‌آید ولی `total` باید ۱۵۰
       * بماند — همان چیزی که UI برای هشدار «۵۰ نفر جا نشد» لازم دارد. اگر
       * این‌جا `data` را برش نمی‌دادیم، تست بی‌ارزش سبز می‌شد.
       */
      const start = (page - 1) * limit;
      return send(res, 200, {
        data: filtered.slice(start, start + limit),
        pagination: {
          page,
          limit,
          total: filtered.length,
          totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
        },
      });
    }

    if (path === '/api/club/campaigns' && req.method === 'POST') {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      const recipients = (body.customerIds ?? []).map(id => {
        const customer = clubCustomers.find(item => item.id === id);
        return {
          fullName: customer?.fullName ?? 'مشتری',
          phone: customer?.phone ?? '09120000000',
        };
      });
      const campaign = {
        id: `camp-${campaigns.length + 1}`,
        status: 'pending',
        message: body.message,
        recipientCount: recipients.length,
        sentCount: 0,
        recipients,
        reviewNote: null,
        reviewedAt: null,
        sentAt: null,
        sendError: null,
        createdAt: new Date().toISOString(),
      };
      campaigns = [campaign, ...campaigns];
      return send(res, 201, campaign);
    }
    if (path === '/api/club/campaigns' && req.method === 'GET') {
      return send(res, 200, campaigns);
    }

    // ── پیامک خودکار باشگاه: تولد و ترمیم ──
    if (path === '/api/club/automatic-sms/settings') {
      if (req.method === 'GET') {
        return send(res, 200, automaticSmsSettings);
      }
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      automaticSmsSettings = { ...automaticSmsSettings, ...body };
      return send(res, 201, automaticSmsSettings);
    }

    if (path === '/api/club/automatic-sms/insights' && req.method === 'GET') {
      return send(res, 200, {
        totalCustomers: clubCustomers.length,
        customersWithBirthDate: 3,
        customersWithoutBirthDate: clubCustomers.length - 3,
        birthdaysToday: 1,
        winbackEligible: 2,
        smsRemaining: 490,
        todayIso: '2026-12-07',
        sendHour: 9,
        sendTimeReached: true,
      });
    }

    if (
      path === '/api/club/automatic-sms/preview/birthday' &&
      req.method === 'GET'
    ) {
      return send(res, 200, {
        kind: 'birthday',
        totalCustomers: clubCustomers.length,
        eligibleCount: 1,
        excludedCount: clubCustomers.length - 1,
        segmentsPerMessage: 1,
        smsCost: 1,
        smsRemaining: 490,
        recipients: [
          {
            customerId: clubCustomers[0].id,
            fullName: clubCustomers[0].fullName,
            phone: clubCustomers[0].phone,
            message: 'علی رضایی عزیز، تولدت مبارک!',
            lastVisitIso: null,
            exclusionReason: null,
          },
          ...clubCustomers.slice(1).map(customer => ({
            customerId: customer.id,
            fullName: customer.fullName,
            phone: customer.phone,
            message: '',
            lastVisitIso: null,
            exclusionReason: 'تاریخ تولد ثبت نشده',
          })),
        ],
      });
    }

    if (
      path === '/api/club/automatic-sms/preview/winback' &&
      req.method === 'POST'
    ) {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      return send(res, 200, {
        kind: 'winback',
        totalCustomers: clubCustomers.length,
        eligibleCount: (body.customerIds ?? []).length,
        excludedCount: 0,
        segmentsPerMessage: 1,
        smsCost: (body.customerIds ?? []).length,
        smsRemaining: 490,
        recipients: (body.customerIds ?? []).map(id => {
          const customer = clubCustomers.find(item => item.id === id);
          return {
            customerId: id,
            fullName: customer?.fullName ?? 'مشتری',
            phone: customer?.phone ?? '09120000000',
            message: `${customer?.fullName ?? 'مشتری'} عزیز، دلمان تنگ شده`,
            lastVisitIso: '2026-09-01',
            exclusionReason: null,
          };
        }),
      });
    }

    if (path === '/api/club/automatic-sms/winback' && req.method === 'POST') {
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      return send(res, 201, {
        id: 'winback-1',
        recipientCount: (body.customerIds ?? []).length,
        skippedCount: 0,
        scheduledOn: body.scheduledOn ?? '',
      });
    }

    const withAdminFields = campaign => ({
      ...campaign,
      salonName: 'سالن آزمایشی',
      barberFullName: 'آرایشگر نمونه',
      barberPhone: '09120000073',
      packId: campaign.packId ?? null,
      cost: campaign.cost ?? null,
    });

    if (path === '/api/admin/sms-campaigns' && req.method === 'GET') {
      const query = Object.fromEntries(
        new URL(req.url, `http://127.0.0.1:${port}`).searchParams,
      );
      events.push({ path, phase: 'query', query });
      const filtered = query.status
        ? campaigns.filter(campaign => campaign.status === query.status)
        : campaigns;
      const list = filtered.map(withAdminFields);
      const limit = Number(query.limit ?? 10);
      return send(res, 200, {
        data: list,
        pagination: {
          page: Number(query.page ?? 1),
          limit,
          total: list.length,
          totalPages: Math.max(1, Math.ceil(list.length / limit)),
        },
      });
    }

    const campaignAction = path.match(
      /^\/api\/admin\/sms-campaigns\/([^/]+)\/(approve|reject|retry)$/,
    );
    if (campaignAction && req.method === 'PATCH') {
      const [, id, action] = campaignAction;
      const body = await readBody(req);
      events.push({ path, phase: 'body', body });
      const campaign = campaigns.find(item => item.id === id);
      if (!campaign) return send(res, 404, null);
      if (action === 'approve') {
        Object.assign(campaign, {
          status: 'sent',
          sentAt: new Date().toISOString(),
          sentCount: campaign.recipientCount,
          packId: 'pack-e2e',
          cost: 60,
          sendError: null,
          reviewedAt: new Date().toISOString(),
        });
      } else if (action === 'reject') {
        Object.assign(campaign, {
          status: 'rejected',
          reviewedAt: new Date().toISOString(),
          reviewNote: body.note ?? null,
        });
      } else {
        Object.assign(campaign, {
          status: 'sent',
          sentAt: new Date().toISOString(),
          sentCount: campaign.recipientCount,
          packId: 'pack-e2e-retry',
          cost: 60,
          sendError: null,
        });
      }
      return send(res, 200, withAdminFields(campaign));
    }

    const campaignDetail = path.match(
      /^\/api\/admin\/sms-campaigns\/([^/]+)$/,
    );
    if (campaignDetail && req.method === 'GET') {
      const campaign = campaigns.find(item => item.id === campaignDetail[1]);
      if (!campaign) return send(res, 404, null);
      return send(res, 200, withAdminFields(campaign));
    }

    return send(res, 200, []);
  })
  .listen(port, '0.0.0.0');
