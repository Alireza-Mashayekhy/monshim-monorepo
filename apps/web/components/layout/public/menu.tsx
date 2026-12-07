'use client';
import { MenuIcon } from 'lucide-react';
import { useState } from 'react';

import Logo from '@/components/shared/logo';
import { Button } from '@/components/ui/button';

export default function Menu() {
  const [isOpen, setOpen] = useState(false);

  return (
    <>
      <Button variant="ghost" size="icon" onClick={() => setOpen(true)}>
        <MenuIcon className="size-5" />
      </Button>
      <div
        onClick={() => setOpen(false)}
        className={`fixed inset-0 bg-black/40 ${isOpen ? '' : 'hidden'}`}
      />
      {/* پنل کناری منو: ارتفاع از `--vvh` (viewport بصری) می‌آید نه `100dvh`؛
          `dvh` هنگام باز شدن کیبورد/نوار آدرس با layout هم‌گام نمی‌شود و
          پنل می‌تواند از کادر بیرون بزند. */}
      <div
        className={`fixed right-0 top-0 h-[var(--vvh,100dvh)] bg-white min-w-[300px] border-l border-border shadow transition-transform ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}
      >
        <div className="flex justify-center border-b border-border py-2">
          <Logo />
        </div>
      </div>
    </>
  );
}
