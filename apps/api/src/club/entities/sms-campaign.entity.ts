import { BarberProfile } from 'src/barber/entities/barber.entity';
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { SmsCampaignStatus } from '../constants';

/** یک گیرندهٔ کمپین در لحظهٔ ثبت — اسنپ‌شات تا بعداً تغییر/حذف مشتری روی سابقهٔ ارسال اثر نگذارد. */
export interface SmsCampaignRecipient {
  fullName: string;
  phone: string;
}

/**
 * کمپین ارسال گروهی پیامک باشگاه مشتریان.
 *
 * آرایشگر مشتریان را انتخاب و متن را می‌نویسد؛ کمپین با status=pending
 * ثبت می‌شود و **فقط با تأیید ادمین** (`SmsCampaignsAdminController`)
 * از طریق `SmsIrService.sendBulk` ارسال می‌گردد. شماره‌ها به‌صورت
 * اسنپ‌شات در `recipients` نگه داشته می‌شوند (حداکثر ۱۰۰ تا — سقف SMS.ir).
 */
@Entity('club_sms_campaigns')
export class SmsCampaign {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'barber_id', type: 'char', length: 36 })
  barberId: string;

  @Column({ type: 'text' })
  message: string;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status: SmsCampaignStatus;

  /** اسنپ‌شات گیرنده‌ها در زمان ثبت: [{ fullName, phone }] */
  @Column({ type: 'json' })
  recipients: SmsCampaignRecipient[];

  @Column({ name: 'recipient_count', type: 'int' })
  recipientCount: number;

  /** تعداد واقعاً ارسال‌شده (پس از موفقیت = recipientCount). */
  @Column({ name: 'sent_count', type: 'int', default: 0 })
  sentCount: number;

  /** کاربر ادمینی که بررسی کرد (تأیید یا رد). */
  @Column({ name: 'reviewed_by', type: 'int', nullable: true })
  reviewedBy: number | null;

  @Column({ name: 'reviewed_at', type: 'datetime', nullable: true })
  reviewedAt: Date | null;

  /** یادداشت ردِ ادمین (برای نمایش به آرایشگر). */
  @Column({ name: 'review_note', type: 'varchar', length: 500, nullable: true })
  reviewNote: string | null;

  @Column({ name: 'sent_at', type: 'datetime', nullable: true })
  sentAt: Date | null;

  /** PackId برگشتی از SMS.ir (مجموعهٔ ارسال). */
  @Column({ name: 'pack_id', type: 'varchar', length: 64, nullable: true })
  packId: string | null;

  /**
   * آرایهٔ شناسه‌های یکتای هر پیامک برگشتی از SMS.ir.
   *
   * ⚠️ `name` صریح است: بقیهٔ ستون‌ها snake_case هستند (`pack_id`،
   * `sent_at`، ...) و فایل `sql/club-sms-campaigns.sql` هم `message_ids`
   * می‌سازد. بدون این نام، TypeORM ستون `messageIds` را می‌خواست و در
   * production (که جدول با SQL ساخته می‌شود) هر خواندن/نوشتن کمپین با
   * `ER_BAD_FIELD_ERROR` و در نتیجه ۵۰۳ شکست می‌خورد.
   */
  @Column({ name: 'message_ids', type: 'json', nullable: true })
  messageIds: number[] | null;

  /** اعتبار مصرفی برگشتی از SMS.ir. */
  @Column({ type: 'decimal', precision: 12, scale: 3, nullable: true })
  cost: number | null;

  /** متن خطای ارسال وقتی status=failed. */
  @Column({ name: 'send_error', type: 'varchar', length: 500, nullable: true })
  sendError: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @ManyToOne(() => BarberProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'barber_id', referencedColumnName: 'id' })
  barber: BarberProfile;
}
