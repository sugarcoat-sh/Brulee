import { ref } from 'vue'
import { isExtension } from './extension'
import { faqUrl } from './faq'
import { isNative } from './native'

/**
 * "Get the app" suggestions for the web app: the Android or iPhone app on a
 * phone (they add autofill and passkeys), the extension in a desktop
 * Chromium browser (filling and passkeys on sites). Nothing is suggested
 * inside the apps or the extension themselves, or where there is nothing to
 * offer (Firefox, desktop Safari).
 *
 * Download links come from the build (VITE_ANDROID_APP_URL,
 * VITE_IOS_APP_URL, VITE_EXTENSION_URL: a store listing or a hosted file).
 * Until one is set, the suggestion opens the FAQ's install steps instead.
 */

export type AppTarget = 'android' | 'ios' | 'extension'

interface Offer {
  target: AppTarget
  /** Short label: "Get the Android app". */
  title: string
  /** Shorter still, for the narrow desktop sidebar. */
  shortTitle: string
  /** One-line version of benefit for the sidebar. */
  shortBenefit: string
  /** What it adds over the web app. */
  benefit: string
  href: string
  /** True when href is a real download / store page, not instructions. */
  direct: boolean
  /** True when href is the file itself (the APK): download it in place. */
  file: boolean
}

const env = import.meta.env as Record<string, string | undefined>
export const downloads: Record<AppTarget, string | undefined> = {
  android: env.VITE_ANDROID_APP_URL || undefined,
  ios: env.VITE_IOS_APP_URL || undefined,
  extension: env.VITE_EXTENSION_URL || undefined,
}

const copy: Record<AppTarget, { title: string, shortTitle: string, benefit: string, shortBenefit: string }> = {
  android: { title: 'Get the Android app', shortTitle: 'Get the Android app', benefit: 'Fill passwords and passkeys in any app or browser.', shortBenefit: 'Autofill everywhere' },
  ios: { title: 'Get the iPhone app', shortTitle: 'Get the iPhone app', benefit: 'Fill passwords and passkeys with AutoFill.', shortBenefit: 'AutoFill everywhere' },
  extension: { title: 'Add Brulee to your browser', shortTitle: 'Add to your browser', benefit: 'Fill passwords and sign in with passkeys on sites.', shortBenefit: 'Fill logins and passkeys' },
}

/** Which companion fits this browser, if any. */
export function detectTarget(nav: Navigator = navigator): AppTarget | null {
  if (isNative || isExtension) return null
  const ua = nav.userAgent
  if (/Android/i.test(ua)) return 'android'
  // iPadOS reports itself as a Mac; touch gives it away.
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'ios'
  if (/Mobi/i.test(ua) || /Firefox|FxiOS/.test(ua)) return null
  const brands = (nav as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands
  const chromium = brands ? brands.some(b => b.brand === 'Chromium') : /Chrome\/\d+/.test(ua)
  const version = Number(/Chrome\/(\d+)/.exec(ua)?.[1] ?? 0)
  return chromium && (version === 0 || version >= 116) ? 'extension' : null
}

/*
 * The extension marks the Brulee web app's own page (and only that page)
 * with data-brulee-extension, so the browser suggestion disappears once
 * it's installed. It may arrive after the app starts, so watch for it.
 */
export const extensionInstalled = ref(false)
if (typeof document !== 'undefined') {
  const root = document.documentElement
  const check = () => (extensionInstalled.value = root.hasAttribute('data-brulee-extension'))
  check()
  if (!extensionInstalled.value) {
    const observer = new MutationObserver(() => check() && observer.disconnect())
    observer.observe(root, { attributes: true, attributeFilter: ['data-brulee-extension'] })
  }
}

/** "Chrome", "Edge", "Brave"…, for "Add Brulee to Chrome". */
export function browserName(nav: Navigator = navigator) {
  const brands = (nav as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands?.map(b => b.brand) ?? []
  const ua = nav.userAgent
  if ('brave' in nav || brands.includes('Brave')) return 'Brave'
  if (brands.includes('Microsoft Edge') || /Edg\//.test(ua)) return 'Edge'
  if (brands.includes('Opera') || /OPR\//.test(ua)) return 'Opera'
  if (brands.includes('Google Chrome') || /Chrome\//.test(ua)) return 'Chrome'
  return 'your browser'
}

export function offerFor(target: AppTarget | null): Offer | null {
  if (!target) return null
  const href = downloads[target]
  const browser = browserName()
  const text = target === 'extension' ? { ...copy.extension, title: `Add Brulee to ${browser}`, shortTitle: `Add to ${browser}` } : copy[target]
  return { target, ...text, href: href ?? faqUrl(`get-${target}`), direct: !!href, file: !!href && /\.apk$/i.test(new URL(href, location.href).pathname) }
}

/* The hint in the vault can be dismissed; Settings always keeps the link. */
const DISMISS_KEY = 'brulee.getAppDismissed'
function readDismissed() {
  try {
    return localStorage.getItem(DISMISS_KEY) === '1'
  }
  catch {
    return false
  }
}
export const hintDismissed = ref(readDismissed())
export function dismissHint() {
  hintDismissed.value = true
  try {
    localStorage.setItem(DISMISS_KEY, '1')
  }
  catch {}
}
