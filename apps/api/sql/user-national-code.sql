-- اضافه کردن ستون کد ملی (national_code) به جدول کاربران برای احراز هویت بانکی و تطبیق شاهکار با زحل
-- فقط برای محیط production مورد نیاز است (در dev از synchronize تایپ‌ارم استفاده می‌شود)

-- ⚠️ نام جدول `user` است (کلاس entity با `@Entity()` یعنی نام کلاس)، نه
-- `users`. با نام اشتباه MySQL خطای ER_NO_SUCH_TABLE می‌دهد و ستون اضافه
-- نمی‌شود، در حالی که کد به `national_code` نیاز دارد.
ALTER TABLE user ADD COLUMN national_code VARCHAR(10) NULL;
ALTER TABLE user ADD UNIQUE KEY uq_user_national_code (national_code);
