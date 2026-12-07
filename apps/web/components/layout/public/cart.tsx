'use client';
import { ShoppingBag } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';

export default function Cart() {
  const [isOpen, setOpen] = useState(false);

  return (
    <>
      <Button variant="ghost" size="icon" onClick={() => setOpen(true)}>
        <ShoppingBag className="size-5" />
      </Button>
      <div
        onClick={() => setOpen(false)}
        className={`fixed inset-0 bg-black/40 ${isOpen ? '' : 'hidden'}`}
      />
      {/* مثل منوی موبایل: ارتفاع از `--vvh` (viewport بصری) تا با کیبورد و
          نوار آدرس هم‌گام بماند. */}
      <div
        className={`fixed left-0 top-0 h-[var(--vvh,100dvh)] bg-white min-w-[300px] border-l border-border shadow transition-transform ${isOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        <div className="flex justify-center py-2"></div>
      </div>
    </>
  );
}
