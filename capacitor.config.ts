import type { CapacitorConfig } from '@capacitor/cli'

/**
 * Native shells (Android + iOS) around the same Vue app. Build the web part
 * with `npm run build:native` (VITE_BASE_API_URL from .env.native, since the
 * bundled app has no server origin of its own) into dist-native, kept apart
 * from the served web build in dist; it runs `cap sync` itself.
 */
const config: CapacitorConfig = {
  appId: 'online.brulee.app',
  appName: 'Brulee',
  webDir: 'dist-native',
  android: {
    allowMixedContent: false,
  },
  ios: {
    contentInset: 'never',
  },
}

export default config
