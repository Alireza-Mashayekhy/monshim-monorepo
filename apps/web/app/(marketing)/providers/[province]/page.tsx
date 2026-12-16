import { notFound } from 'next/navigation';

import DirectoryPage, {
  directoryMetadata,
} from '@/components/marketing/providers/directory-page';
import { getLocations } from '@/lib/provider-locations';

export const revalidate = 300;
type Props = {
  params: Promise<{ province: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
};
async function resolve(props: Props) {
  const { province: slug } = await props.params;
  const locations = await getLocations();
  if (!locations) throw new Error('Unable to load locations');
  const province = locations.provinces.find(p => p.slug === slug);
  if (!province) notFound();
  return { searchParams: props.searchParams, location: { province } };
}
export async function generateMetadata(props: Props) {
  return directoryMetadata(await resolve(props));
}
export default async function Page(props: Props) {
  return DirectoryPage(await resolve(props));
}
