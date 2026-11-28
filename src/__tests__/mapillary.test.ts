import { describe, expect, it, vi } from 'vitest';
import { mapillaryToken } from '../config/mapillaryToken';
import { MAPILLARY_CLIENT_TOKEN } from '../config/mapillary';

describe('Mapillary token setting', () => {
  it('the setting is empty or a client token — never anything else', () => {
    if (MAPILLARY_CLIENT_TOKEN.trim() === '') expect(mapillaryToken()).toBeNull();
    else expect(mapillaryToken()).toBe(MAPILLARY_CLIENT_TOKEN.trim());
  });
  it('an empty setting turns street photos off without errors', () => {
    expect(mapillaryToken('')).toBeNull();
  });
  it('accepts a client token (MLY|app id|hex)', () => {
    expect(mapillaryToken(' MLY|4142433049200173|72206abe5035850d6743b23a49c41333 ')).toBe('MLY|4142433049200173|72206abe5035850d6743b23a49c41333');
  });
  it('refuses anything else, such as a client secret', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(mapillaryToken('72206abe5035850d6743b23a49c41333')).toBeNull();
    expect(mapillaryToken('MLY|abc')).toBeNull();
    warn.mockRestore();
  });
});
