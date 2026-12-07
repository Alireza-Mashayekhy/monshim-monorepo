import { BarberProfile } from 'src/barber/entities/barber.entity';
import { ClubCustomer } from 'src/club/entities/club-customer.entity';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import type { ClubAutomaticSmsKind } from '../automatic-sms.constants';

/**
 * لاگ هر پیامک خودکارِ ارسال‌شده (یا ناموفق) — یک ردیف برای هر گیرنده.
 *
 * دو نقش دارد:
 *  ۱. **ضد ارسال تکراری:** ستون `dedupe_key` یکتاست؛ سرویس قبل از ارسال
 *     ردیف را درج می‌کند و اگر درج با خطای یکتایی شکست بخورد یعنی همان
 *     پیامک قبلاً رفته و دوباره نمی‌رود. این حتی با اجرای هم‌زمانِ چند
 *     نمونهٔ سرویس هم درست کار می‌کند.
 *  ۲. **شفافیت:** آرایشگر می‌بیند چه کسی، کِی و با چه متنی پیامک گرفت؛
 *     ادمین هم برای پیگیری شکایتِ «پیامک ناخواسته» سند دارد.
 *
 * `status` در همین ردیف به‌روزرسانی می‌شود، نه در یک جدول جدا: ارسالِ
 * هر گیرنده یک عملیات یکپارچه است (درجِ قفل → ارسال → نتیجه).
 */
@Entity('club_automatic_sms_logs')
@Index('IDX_club_auto_sms_dedupe', ['dedupeKey'], { unique: true })
@Index('IDX_club_auto_sms_barber_kind', ['barberId', 'kind', 'createdAt'])
export class ClubAutomaticSmsLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'barber_id', type: 'char', length: 36 })
  barberId: string;

  @ManyToOne(() => BarberProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'barber_id', referencedColumnName: 'id' })
  barber: BarberProfile;

  @Column({ name: 'customer_id', type: 'char', length: 36, nullable: true })
  customerId: string | null;

  @ManyToOne(() => ClubCustomer, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'customer_id' })
  customer: ClubCustomer | null;

  @Column({ type: 'varchar', length: 20 })
  kind: ClubAutomaticSmsKind;

  @Column({ type: 'varchar', length: 20, default: 'sending' })
  status: 'scheduled' | 'sending' | 'sent' | 'failed' | 'skipped';

  /**
   * تاریخ ارسال به‌وقت تهران (`YYYY-MM-DD`) — **فقط برای پیامک ترمیم دستی**.
   *
   * ⚠️ چرا تاریخ و نه «زمان ارسال» کامل؟ چون تصمیم محصول این است که
   * آرایشگر «روز» را انتخاب می‌کند و ساعت ارسال (۹ صبح تهران) ثابت است.
   * پس یک ستون VARCHAR(10) کافی است و مقایسه با «امروزِ تهران» بدون
   * هرگونه ابهام منطقهٔ زمانی انجام می‌شود.
   *
   * `null` یعنی «بدون تاریخ دستی»: پیامک تولد و ترمیم خودکار ماهانه از
   * این ستون استفاده نمی‌کنند و با cron خودشان می‌روند.
   */
  @Column({ name: 'scheduled_on', type: 'varchar', length: 10, nullable: true })
  scheduledOn: string | null;

  /** کلید یکتای ضد تکرار — جزئیات در `automaticSmsTime.automaticSmsDedupeKey`. */
  @Column({ name: 'dedupe_key', type: 'varchar', length: 190 })
  dedupeKey: string;

  /** اسنپ‌شات نام و شماره در لحظهٔ ارسال (مثل recipients کمپین دستی). */
  @Column({ name: 'customer_name', type: 'varchar', length: 160 })
  customerName: string;

  @Column({ type: 'varchar', length: 11 })
  phone: string;

  /** متن نهاییِ رندرشده — دقیقاً همان چیزی که رفت. */
  @Column({ type: 'text' })
  message: string;

  /** دلیل ناموفق بودن/رد شدن (مثلاً «سهمیه کافی نیست»). */
  @Column({
    name: 'error_message',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  errorMessage: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
