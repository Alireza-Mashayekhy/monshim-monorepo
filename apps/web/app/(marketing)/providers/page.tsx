import DirectoryPage, {
  directoryMetadata,
} from '@/components/marketing/providers/directory-page';

export const revalidate = 300;
export const generateMetadata = directoryMetadata;
export default DirectoryPage;
