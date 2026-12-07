import { BarberProfile } from 'src/barber/entities/barber.entity';
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

/**
 * تنظیمات «پیامک‌های خودکار» باشگاه مشتریان — یک ردیف برای هر آرایشگر.
 *
 * دو قابلیت مستقل:
 *  ۱. **تولد:** روز تولد مشتری، صبح، خودکار ارسال می‌شود. فقط یک‌بار در
 *     سال برای هر مشتری (با `club_automatic_sms_logs` تضمین می‌شود).
 *  ۲. **ترمیم:** آرایشگر یک روزِ ارسال و یک بازهٔ «چند روز نیامده» انتخاب
 *     می‌کند؛ در آن روز برای مشتریان واجد شرایط ارسال می‌شود.
 *
 * ⚠️ متن‌ها در همین ردیف ذخیره می‌شوند (نه در یک جدول قالب جدا):
 * هر آرایشگر حداکثر یک متن فعال برای هر نوع دارد و تاریخچهٔ «چه متنی
 * رفت» در لاگ نگه داشته می‌شود. جدول قالبِ جدا فقط یک join اضافه می‌کرد.
 */
@Entity('club_automatic_sms_settings')
export class ClubAutomaticSmsSettings {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'barber_id', type: 'char', length: 36 })
  barberId: string;

  @OneToOne(() => BarberProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'barber_id', referencedColumnName: 'id' })
  barber: BarberProfile;

  @Column({ name: 'birthday_enabled', type: 'boolean', default: false })
  birthdayEnabled: boolean;

  @Column({
    name: 'birthday_message',
    type: 'text',
    nullable: true,
  })
  birthdayMessage: string | null;

  @Column({ name: 'winback_enabled', type: 'boolean', default: false })
  winbackEnabled: boolean;

  @Column({
    name: 'winback_message',
    type: 'text',
    nullable: true,
  })
  winbackMessage: string | null;

  /**
   * روز اجرای ترمیم در ماه — `1..28`.
   *
   * چرا حداکثر ۲۸؟ تا انتخاب کاربر در هر ماهی معتبر باشد. ۲۹/۳۰/۳۱ در
   * ماه‌های کوتاه «هرگز اجرا نمی‌شود» و یک تنظیمِ خاموشِ نامرئی می‌سازد.
   */
  @Column({ name: 'winback_day_of_month', type: 'int', default: 1 })
  winbackDayOfMonth: number;

  /**
   * حداقل فاصله از آخرین مراجعه (روز) برای واجد شرایط بودن.
   * صفر = فارغ از تاریخچه، همهٔ مشتریانِ دارای سابقه.
   */
  @Column({ name: 'winback_min_days', type: 'int', default: 60 })
  winbackMinDays: number;

  /**
   * آخرین روزی (به وقت تهران، `YYYY-MM-DD`) که هر نوع در آن اجرا شد.
   *
   * ⚠️ چرا در خودِ تنظیمات و نه فقط در لاگ؟ چون cron هر ۱۰ دقیقه اجرا
   * می‌شود و باید دقیقاً «یک‌بار در روز» باشد. این ستون همان قفل سبک است؛
   * لاگ برای ردیابی هر گیرنده است و حجمش با تعداد مشتری‌ها رشد می‌کند.
   */
  @Column({
    name: 'last_birthday_run_on',
    type: 'varchar',
    length: 10,
    nullable: true,
  })
  lastBirthdayRunOn: string | null;

  @Column({
    name: 'last_winback_run_on',
    type: 'varchar',
    length: 10,
    nullable: true,
  })
  lastWinbackRunOn: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
