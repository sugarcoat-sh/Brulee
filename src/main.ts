import { Capacitor } from '@capacitor/core'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import { createApp } from 'vue'
import App from './App.vue'
import { isExtension, isPopup } from './lib/extension'
import { initIdentities } from './lib/identities'
import { installIosStandaloneFixes } from './lib/iosStandalone'
import { installKeyboardReveal } from './lib/keyboardReveal'
import { registerPwa } from './pwa'
import './style.css'

installIosStandaloneFixes()
installKeyboardReveal()
// The extension popup has a fixed size (browsers cap it at 800×600).
if (isPopup) document.documentElement.classList.add('extension-popup')
// Opens identities with no lock before the first render, so the vault shows at once.
await initIdentities()
createApp(App).mount('#app')
// The native shells bundle the app; no service worker there.
if (!Capacitor.isNativePlatform() && !isExtension) registerPwa()

// iOS Safari ignores `user-scalable=no`; cancel its pinch gestures directly.
for (const type of ['gesturestart', 'gesturechange'])
  document.addEventListener(type, e => e.preventDefault(), { passive: false })
