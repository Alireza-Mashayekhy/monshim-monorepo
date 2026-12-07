import * as React from 'react';

import { cn } from '@/lib/utils';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        // `field-sizing-content` ارتفاع را با متن رشد می‌دهد. بدون سقف، متن
        // طولانی یک Textarea را از ارتفاع شیت بلندتر می‌کند؛ بعد مرورگر برای
        // «دیده‌شدن فیلد فوکوس‌شده» تا بالای آن اسکرول می‌کند و هدر/فیلدهای
        // بالایی از دید خارج می‌شوند. سقف `50dvh` رشد را متعادل نگه می‌دارد
        // و از آن به بعد خود Textarea اسکرول می‌شود (رفتار استاندارد
        // Textareaهای معمولی). با کیبورد باز `dvh` هم کوچک می‌شود؛ پس فیلد
        // هرگز از فضای دیدِ باقی‌مانده بلندتر نمی‌شود.
        'flex field-sizing-content max-h-[50dvh] min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
