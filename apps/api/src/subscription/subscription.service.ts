import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isRuntimeFlagEnabled } from 'src/common/config/runtime-flags';
import { In, IsNull, MoreThan, Not, Repository } from 'typeorm';

import {
  PUBLIC_PAGE_PLAN_TYPE,
  PUBLIC_PAGE_PURCHASE_PLAN_KEYS,
  SMS_PLAN_TYPE,
  SMS_PURCHASE_PLAN_KEYS,
  SMS_TRIAL_PLAN_KEY,
  SUBSCRIPTION_PLANS,
} from './constants';
import { UpdateSubscriptionPlanDto } from './dto/update-subscription.dto';
import { SubscriptionPlan } from './entities/subscription-plan.entity';

@Injectable()
export class SubscriptionService implements OnModuleInit {
  constructor(
    @InjectRepository(SubscriptionPlan)
    private readonly subscriptionPlanRepo: Repository<SubscriptionPlan>,
  ) {}

  async onModuleInit() {
    if (!isRuntimeFlagEnabled('ENABLE_STARTUP_DATA_TASKS')) {
      return;
    }

    await this.seedPlans();
  }

  async seedPlans() {
    for (const definition of SUBSCRIPTION_PLANS) {
      const existing = await this.subscriptionPlanRepo.findOne({
        where: { planKey: definition.planKey },
      });

      if (existing) {
        existing.name = definition.name;
        existing.description = definition.description;
        existing.durationDays = definition.durationDays;
        existing.sortOrder = definition.sortOrder;
        existing.planType = definition.planType;
        existing.isActive = true;

        await this.subscriptionPlanRepo.save(existing);
        continue;
      }

      const plan = this.subscriptionPlanRepo.create({
        planKey: definition.planKey,
        name: definition.name,
        smsCount: definition.smsCount,
        price: definition.price,
        durationDays: definition.durationDays,
        description: definition.description,
        isActive: true,
        sortOrder: definition.sortOrder,
        planType: definition.planType,
      });

      await this.subscriptionPlanRepo.save(plan);
    }

    // غیرفعال کردن پلن‌های قدیمی که هارد‌کد نیستند
    await this.subscriptionPlanRepo
      .createQueryBuilder()
      .update(SubscriptionPlan)
      .set({ isActive: false })
      .where('plan_key IS NULL OR plan_key NOT IN (:...keys)', {
        keys: SUBSCRIPTION_PLANS.map(plan => plan.planKey),
      })
      .execute();
  }

  async findAll() {
    return this.subscriptionPlanRepo.find({
      where: {
        planKey: In(SUBSCRIPTION_PLANS.map(plan => plan.planKey)),
      },
      order: {
        sortOrder: 'ASC',
      },
    });
  }

  /**
   * پلن‌هایی که یک کد تخفیف می‌تواند به آن‌ها محدود شود.
   *
   * هر دو نوع برمی‌گردد (`sms` و `public_page`) و **فقط پلن‌های فعال**،
   * چون محدودکردن کد به پلنی که غیرفعال است یعنی کدی که هیچ‌وقت قابل
   * استفاده نیست. پلن‌های آزمایشی/رایگان هم کنار گذاشته می‌شوند: تخفیف
   * روی قیمت صفر بی‌معناست.
   */
  async findDiscountPlans() {
    return this.subscriptionPlanRepo.find({
      where: {
        isActive: true,
        price: MoreThan(0),
      },
      order: { planType: 'ASC', sortOrder: 'ASC', price: 'ASC' },
      select: {
        id: true,
        name: true,
        planKey: true,
        planType: true,
        price: true,
        smsCount: true,
        durationDays: true,
      },
    });
  }

  async findActive() {
    return this.subscriptionPlanRepo.find({
      where: [
        { isActive: true, planKey: Not(SMS_TRIAL_PLAN_KEY) },
        { isActive: true, planKey: IsNull() },
      ],
      order: {
        sortOrder: 'ASC',
        price: 'ASC',
      },
    });
  }

  /**
   * پلن‌های فعالِ اشتراک پیامکی — همان پلن‌هایی که صفحهٔ «اشتراک» در
   * داشبورد نمایش می‌دهد. پلن‌های پروفایل اختصاصی اینجا نیستند.
   */
  async findActiveSmsPlans() {
    return this.subscriptionPlanRepo.find({
      where: {
        isActive: true,
        planType: SMS_PLAN_TYPE,
        planKey: In([...SMS_PURCHASE_PLAN_KEYS]),
        price: MoreThan(0),
      },
      order: {
        sortOrder: 'ASC',
        price: 'ASC',
      },
    });
  }

  /**
   * پلن‌های قابل انتخاب برای خرید/تمدید «پروفایل اختصاصی».
   *
   * پلن دورهٔ رایگان عمداً اینجا نیست: آن پلن فقط یک‌بار و خودکار پس از
   * ثبت‌نام اعطا می‌شود و قابل خرید نیست.
   */
  async findPublicPagePurchasePlans() {
    return this.subscriptionPlanRepo.find({
      where: {
        isActive: true,
        planType: PUBLIC_PAGE_PLAN_TYPE,
        planKey: In([...PUBLIC_PAGE_PURCHASE_PLAN_KEYS]),
      },
      order: {
        sortOrder: 'ASC',
        price: 'ASC',
      },
    });
  }

  /** پلن قابل خرید/تمدید پروفایل اختصاصی را بر اساس شناسه پیدا می‌کند. */
  async findPublicPagePurchasePlan(
    id: string,
  ): Promise<SubscriptionPlan | null> {
    const plan = await this.subscriptionPlanRepo.findOne({ where: { id } });

    if (
      !plan ||
      !plan.isActive ||
      plan.planType !== PUBLIC_PAGE_PLAN_TYPE ||
      !plan.planKey ||
      !(PUBLIC_PAGE_PURCHASE_PLAN_KEYS as readonly string[]).includes(
        plan.planKey,
      )
    ) {
      return null;
    }

    return plan;
  }

  async findOne(id: string) {
    const plan = await this.subscriptionPlanRepo.findOne({
      where: { id },
    });

    if (!plan) {
      throw new NotFoundException('پلن اشتراک مورد نظر یافت نشد');
    }

    return plan;
  }

  async update(id: string, dto: UpdateSubscriptionPlanDto) {
    const plan = await this.findOne(id);

    if (dto.price !== undefined) {
      plan.price = dto.price;
    }

    if (dto.smsCount !== undefined) {
      plan.smsCount = dto.smsCount;
    }

    return this.subscriptionPlanRepo.save(plan);
  }
}
