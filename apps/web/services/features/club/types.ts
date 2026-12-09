export interface ClubGroup {
  id: string;
  name: string;
  customersCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface ClubCustomer {
  id: string;
  fullName: string;
  phone: string;
  groupId?: string | null;
  /** رابطهٔ گروه — بسته به پاسخ سرور ممکن است نباشد */
  group?: { id: string; name: string } | null;
  /**
   * تاریخ تولد میلادی (`YYYY-MM-DD`) — مبنای «پیامک تولد».
   * رشته است (نه Date) تا هنگام نمایش به شمسی تبدیل شود؛ `null` یعنی ثبت نشده.
   */
  birthDate?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface ClubCustomerQuery {
  page?: number;
  limit?: number;
  search?: string;
  groupId?: string;
}

export interface CreateClubCustomerDto {
  fullName: string;
  phone: string;
  groupId?: string | null;
  /** تاریخ تولد میلادی `YYYY-MM-DD` — اختیاری، برای پیامک تولد */
  birthDate?: string | null;
}

export interface UpdateClubCustomerDto {
  fullName?: string;
  /** شمارهٔ موبایل؛ با ارقام انگلیسی و قالب 09xxxxxxxxx */
  phone?: string;
  /** مقدار null برای حذف گروه */
  groupId?: string | null;
  /** تاریخ تولد میلادی `YYYY-MM-DD`؛ `null` تاریخ ثبت‌شده را پاک می‌کند */
  birthDate?: string | null;
}

export interface CreateCustomerGroupDto {
  name: string;
}

export const REMINDER_HOURS_OPTIONS = [1, 2, 4, 6, 12, 24] as const;

export interface CreateManualBookingDto {
  /** شناسه مشتری باشگاه */
  clubCustomerId: string;
  serviceId?: string;
  serviceIds?: string[];
  /** YYYY-MM-DD */
  date: string;
  /** HH:mm */
  time: string;
  barberNote?: string;
  customerNote?: string;
  sendDepositLink?: boolean;
  sendSmsReminder?: boolean;
  reminderHours?: number;
}
