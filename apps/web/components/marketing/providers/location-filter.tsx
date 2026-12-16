'use client';

import { MapPin } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { locationPath } from '@/lib/provider-location-path';
import type { City, Province } from '@/lib/provider-locations';

export default function LocationFilter({
  provinces,
  cities,
  initialProvince = '',
  initialCity = '',
}: {
  provinces: Province[];
  cities: City[];
  initialProvince?: string;
  initialCity?: string;
}) {
  const router = useRouter();
  const [province, setProvince] = useState(initialProvince);
  const [city, setCity] = useState(initialCity);
  const selected = provinces.find(p => p.slug === province);
  const selectClass =
    'h-11 w-full rounded-xl border border-border bg-white px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  return (
    <form
      className="mb-8 rounded-2xl border border-border bg-primary-3 p-4 sm:p-5"
      onSubmit={event => {
        event.preventDefault();
        router.push(
          province ? locationPath(province, city || undefined) : '/providers',
        );
      }}
    >
      <p className="mb-3 flex items-center gap-2 text-sm font-bold text-foreground">
        <MapPin size={17} className="text-primary" aria-hidden="true" />
        جست‌وجوی سالن بر اساس موقعیت
      </p>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end">
        <label className="space-y-1 text-xs font-bold">
          <span>استان</span>
          <select
            className={selectClass}
            value={province}
            onChange={e => {
              setProvince(e.target.value);
              setCity('');
            }}
          >
            <option value="">همهٔ استان‌ها</option>
            {provinces.map(p => (
              <option key={p.id} value={p.slug}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-bold">
          <span>شهر</span>
          <select
            className={selectClass}
            value={city}
            disabled={!selected}
            onChange={e => setCity(e.target.value)}
          >
            <option value="">همهٔ شهرها</option>
            {cities
              .filter(c => c.provinceId === selected?.id)
              .map(c => (
                <option key={c.id} value={c.slug}>
                  {c.name}
                </option>
              ))}
          </select>
        </label>
        <button
          type="submit"
          className="h-11 rounded-xl bg-primary px-6 text-sm font-bold text-white hover:opacity-90"
        >
          نمایش سالن‌ها
        </button>
        <button
          type="button"
          onClick={() => {
            setProvince('');
            setCity('');
            router.push('/providers');
          }}
          className="h-11 rounded-xl border border-border bg-white px-4 text-sm font-bold"
        >
          پاک کردن
        </button>
      </div>
    </form>
  );
}
