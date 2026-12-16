import { notFound } from 'next/navigation';

import DirectoryPage, {
  directoryMetadata,
} from '@/components/marketing/providers/directory-page';
import { getLocations } from '@/lib/provider-locations';

export const revalidate = 300;
type Props = {
  params: Promise<{ province: string; city: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};
async function resolve(props: Props) {
  const { province: provinceSlug, city: citySlug } = await props.params;
  const locations = await getLocations();
  if (!locations) throw new Error('Unable to load locations');
  const province = locations.provinces.find(p => p.slug === provinceSlug);
  const city = locations.cities.find(
    c => c.slug === citySlug && c.provinceId === province?.id,
  );
  if (!province || !city) notFound();
  return { searchParams: props.searchParams, location: { province, city } };
}
export async function generateMetadata(props: Props) {
  return directoryMetadata(await resolve(props));
}
export default async function Page(props: Props) {
  return DirectoryPage(await resolve(props));
}
