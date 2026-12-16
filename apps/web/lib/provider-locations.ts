import { fetchPublicApi } from '@/lib/public-api';

export type Province = { id: number; name: string; slug: string };
export type City = {
  id: number;
  name: string;
  slug: string;
  provinceId: number;
};
export type DirectoryLocation = {
  province: { name: string; slug: string };
  city: { name: string; slug: string } | null;
};

export async function getLocations() {
  return fetchPublicApi<{ provinces: Province[]; cities: City[] }>(
    '/locations/catalog',
  );
}
