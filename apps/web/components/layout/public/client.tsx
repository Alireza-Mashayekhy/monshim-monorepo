'use client';

import {
  Calendar,
  Headphones,
  Home,
  LayoutDashboard,
  Search,
  User,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import React from 'react';

import { useCurrentUser } from '@/services/features/auth/hooks';

interface UserLayoutClientProps {
  children: React.ReactNode;
  showNav?: boolean;
}

export default function UserLayoutClient({
  children,
  showNav = true,
}: UserLayoutClientProps) {
  const pathname = usePathname();
  const { isBarber } = useCurrentUser();
  const isActive = (path: string) => pathname === path;

  return (
    <div className="min-h-screen flex justify-center w-full">
      <div className="w-full shadow-xl min-h-screen relative flex flex-col">
        {/* `env(safe-area-inset-bottom)`: فضای زیر محتوا و موقعیت نوار پایین
            و دکمهٔ پشتیبانی با ناحیهٔ ایمن آیفون جمع می‌شود؛ در دستگاه‌های
            بدون بریدگی برابر همان مقادیر قبلی است. */}
        <div
          className={`flex-1 overflow-y-auto ${
            showNav ? 'pb-[calc(5rem+env(safe-area-inset-bottom))]' : ''
          }`}
        >
          {children}
        </div>

        {showNav && !isActive('/panel/support') && (
          <Link href="/panel/support">
            <button
              className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] right-4 z-40 bg-white text-primary-600 p-3 rounded-xl shadow-lg border border-primary-100 active:scale-95 transition-transform"
              title="پشتیبانی آنلاین"
            >
              <Headphones size={24} />
            </button>
          </Link>
        )}

        {showNav && (
          <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] w-[calc(100vw-32px)] left-4 right-4 bg-white border border-border rounded-xl p-2 flex justify-between items-center z-50">
            <Link
              href="/panel/home"
              className={`flex flex-col items-center gap-1 transition-all w-17 ${
                isActive('/panel/home')
                  ? 'bg-[#E6F9F6] text-[#0F766E] px-2 pb-1 pt-2 rounded-lg font-bold'
                  : 'text-gray-400 hover:text-gray-600 px-2 pb-1 pt-2'
              }`}
            >
              <Home
                size={20}
                className={
                  isActive('/panel/home') ? 'text-[#0F766E]' : 'text-gray-400'
                }
              />
              <span className="text-[11px]">خانه</span>
            </Link>

            <Link
              href="/panel/explore"
              className={`flex flex-col items-center gap-1 transition-all w-17 ${
                isActive('/panel/explore')
                  ? 'bg-[#E6F9F6] text-[#0F766E] px-2 pb-1 pt-2 rounded-lg font-bold'
                  : 'text-gray-400 hover:text-gray-600 px-2 pb-1 pt-2'
              }`}
            >
              <Search
                size={20}
                className={
                  isActive('/panel/explore') ? 'text-[#0F766E]' : 'text-gray-400'
                }
              />
              <span className="text-[11px]">جستجو</span>
            </Link>

            <Link
              href="/panel/appointments"
              className={`flex flex-col items-center gap-1 transition-all w-17 ${
                isActive('/panel/appointments')
                  ? 'bg-[#E6F9F6] text-[#0F766E] px-2 pb-1 pt-2 rounded-lg font-bold'
                  : 'text-gray-400 hover:text-gray-600 px-2 pb-1 pt-2'
              }`}
            >
              <Calendar
                size={20}
                className={
                  isActive('/panel/appointments') ? 'text-[#0F766E]' : 'text-gray-400'
                }
              />
              <span className="text-[11px]">نوبت‌ها</span>
            </Link>

            {isBarber && (
              <Link
                href="/dashboard"
                className={`flex flex-col items-center gap-1 transition-all w-17 ${
                  pathname.startsWith('/dashboard')
                    ? 'bg-[#E6F9F6] text-[#0F766E] px-2 pb-1 pt-2 rounded-lg font-bold'
                    : 'text-gray-400 hover:text-gray-600 px-2 pb-1 pt-2'
                }`}
              >
                <LayoutDashboard
                  size={20}
                  className={
                    pathname.startsWith('/dashboard')
                      ? 'text-[#0F766E]'
                      : 'text-gray-400'
                  }
                />
                <span className="text-[11px]">داشبورد</span>
              </Link>
            )}

            <Link
              href="/panel/profile"
              className={`flex flex-col items-center gap-1 transition-all w-17 ${
                isActive('/panel/profile')
                  ? 'bg-[#E6F9F6] text-[#0F766E] px-2 pb-1 pt-2 rounded-lg font-bold'
                  : 'text-gray-400 hover:text-gray-600 px-2 pb-1 pt-2'
              }`}
            >
              <User
                size={20}
                className={
                  isActive('/panel/profile') ? 'text-[#0F766E]' : 'text-gray-400'
                }
              />
              <span className="text-[11px]">پروفایل</span>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
