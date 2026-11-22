import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { urlBase64ToUint8Array, pushSupport } from './push';

describe('push utilities', () => {
  describe('urlBase64ToUint8Array', () => {
    it('handles padding correctly for different length remainders', () => {
      // Length % 4 === 2 (needs 2 '=')
      const arr2 = urlBase64ToUint8Array('AQ');
      expect(Array.from(arr2)).toEqual([1]);

      // Length % 4 === 3 (needs 1 '=')
      const arr3 = urlBase64ToUint8Array('AQI');
      expect(Array.from(arr3)).toEqual([1, 2]);

      // Length % 4 === 0 (needs 0 '=')
      const arr0 = urlBase64ToUint8Array('AQID');
      expect(Array.from(arr0)).toEqual([1, 2, 3]);
    });

    it('handles - and _ conversion', () => {
      // '-' in base64url is '+' in standard base64 (value 62)
      // '_' in base64url is '/' in standard base64 (value 63)
      // '-w' in base64url -> '+w==' -> [251]
      const arrDash = urlBase64ToUint8Array('-w');
      expect(Array.from(arrDash)).toEqual([251]);

      // '_v8' in base64url -> '/v8=' -> [254, 255]
      const arrUnderscore = urlBase64ToUint8Array('_v8');
      expect(Array.from(arrUnderscore)).toEqual([254, 255]);

      // '-_8' in base64url -> '+/8=' -> [251, 255]
      const arrBoth = urlBase64ToUint8Array('-_8');
      expect(Array.from(arrBoth)).toEqual([251, 255]);
    });

    it('decodes known RFC 4648 test vectors', () => {
      // "" -> []
      expect(Array.from(urlBase64ToUint8Array(''))).toEqual([]);

      // "f" -> "Zg" -> [102]
      expect(Array.from(urlBase64ToUint8Array('Zg'))).toEqual([102]);

      // "fo" -> "Zm8" -> [102, 111]
      expect(Array.from(urlBase64ToUint8Array('Zm8'))).toEqual([102, 111]);

      // "foo" -> "Zm9v" -> [102, 111, 111]
      expect(Array.from(urlBase64ToUint8Array('Zm9v'))).toEqual([102, 111, 111]);

      // "foob" -> "Zm9vYg" -> [102, 111, 111, 98]
      expect(Array.from(urlBase64ToUint8Array('Zm9vYg'))).toEqual([102, 111, 111, 98]);

      // "fooba" -> "Zm9vYmE" -> [102, 111, 111, 98, 97]
      expect(Array.from(urlBase64ToUint8Array('Zm9vYmE'))).toEqual([102, 111, 111, 98, 97]);

      // "foobar" -> "Zm9vYmFy" -> [102, 111, 111, 98, 97, 114]
      expect(Array.from(urlBase64ToUint8Array('Zm9vYmFy'))).toEqual([102, 111, 111, 98, 97, 114]);
    });
  });

  describe('pushSupport', () => {
    beforeEach(() => {
      vi.stubEnv('NODE_ENV', 'production');
    });

    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('returns unsupported in development environment', () => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubGlobal('window', {
        PushManager: class {},
        Notification: class {},
        matchMedia: () => ({ matches: false }),
      });
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        serviceWorker: {},
      });
      expect(pushSupport()).toBe('unsupported');
    });

    it('returns ios-needs-install on iOS when not in standalone mode', () => {
      vi.stubGlobal('window', {
        PushManager: class {},
        Notification: class {},
        matchMedia: (query: string) => ({
          matches: false,
          media: query,
        }),
      });
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X)',
        platform: 'iPhone',
        maxTouchPoints: 5,
        standalone: false,
        serviceWorker: {},
      });
      expect(pushSupport()).toBe('ios-needs-install');
    });

    it('returns supported on desktop when all prerequisites are present', () => {
      vi.stubGlobal('window', {
        PushManager: class {},
        Notification: class {},
        matchMedia: () => ({ matches: false }),
      });
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        platform: 'MacIntel',
        maxTouchPoints: 0,
        serviceWorker: {},
      });
      expect(pushSupport()).toBe('supported');
    });

    it('returns unsupported when Notification is missing', () => {
      vi.stubGlobal('window', {
        PushManager: class {},
      });
      vi.stubGlobal('navigator', {
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
        serviceWorker: {},
      });
      expect(pushSupport()).toBe('unsupported');
    });
  });
});
