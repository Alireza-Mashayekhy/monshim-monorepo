import { BarberProfile } from 'src/barber/entities/barber.entity';
import { User } from 'src/users/entities/user.entity';
import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { CustomerGroup } from './customer-group.entity';

@Entity('club_customers')
@Unique(['barberId', 'customerId'])
export class ClubCustomer {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'barber_id', type: 'char', length: 36 })
  barberId: string;

  @Column({ name: 'customer_id' })
  customerId: number;

  @Column({ name: 'group_id', type: 'char', length: 36, nullable: true })
  groupId: string | null;

  @Column({ length: 160 })
  fullName: string;

  @Column({ length: 11 })
  phone: string;

  /**
   * تاریخ تولد مشتری — **مبنای پیامک تولد** (`birthday`).
   *
   * ⚠️ چرا در رکورد باشگاه و نه فقط روی حساب `User`؟
   * حساب کاربری مشتری ممکن است هرگز ثبت‌نام نکرده باشد (آرایشگر فقط نام و
   * شماره را وارد می‌کند و `findOrCreateUser` حسابی بدون تاریخ تولد
   * می‌سازد). اگر تنها منبع تاریخ تولد `User.birthDate` بود، تب «تولد»
   * برای تقریباً همهٔ مشتریان باشگاه خالی می‌ماند و آرایشگر هیچ راهی برای
   * پر کردنش نداشت. حالا آرایشگر همان‌جا در فرم مشتری تاریخ تولد را ثبت
   * می‌کند و سرویس اول این ستون و بعد (برای رکوردهای قدیمی که ستون‌شان
   * خالی است) `User.birthDate` را می‌خواند.
   */
  @Column({ name: 'birth_date', type: 'date', nullable: true })
  birthDate: Date | string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @ManyToOne(() => BarberProfile, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'barber_id', referencedColumnName: 'id' })
  barber: BarberProfile;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customer_id' })
  customer: User;

  @ManyToOne(() => CustomerGroup, group => group.customers, {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'group_id' })
  group: CustomerGroup | null;
}
