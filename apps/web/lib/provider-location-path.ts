export function locationPath(province: string, city?: string) {
  return `/providers/${encodeURIComponent(province)}${city ? `/${encodeURIComponent(city)}` : ''}`;
}
