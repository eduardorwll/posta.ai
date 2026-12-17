import { Platform, requireOptionalNativeModule } from 'expo';

import {
  createCookieBridgeClient,
  filterAllowedCookiesForChannel,
  parseRawCookieHeader,
  type CookieBridgeNativeModule,
} from './cookieBridgeCore';

export {
  createCookieBridgeClient,
  filterAllowedCookiesForChannel,
  parseRawCookieHeader,
  type CookieBridgeNativeModule,
};

const defaultClient = createCookieBridgeClient({
  platformOs: Platform.OS,
  getNativeModule: () => {
    try {
      return requireOptionalNativeModule<CookieBridgeNativeModule>('CookieBridge');
    } catch {
      return null;
    }
  },
});

export const {
  isNativeCookieBridgeAvailable,
  getChannelCookies,
  clearChannelCookies,
  clearAllWebViewCookies,
} = defaultClient;
