import { MAPILLARY_CLIENT_TOKEN } from './mapillary';

/** The token if it looks like a Mapillary client token (MLY|<app id>|<hex>); otherwise null. */
export function mapillaryToken(raw: string = MAPILLARY_CLIENT_TOKEN): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (!/^MLY\|\d+\|[0-9a-f]{20,}$/i.test(t)) {
    console.warn('Mapillary: the token in src/config/mapillary.ts is not a client token (it must start with MLY|). Street photos stay off.');
    return null;
  }
  return t;
}
