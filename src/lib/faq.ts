import { isNative } from './native'

/**
 * Link to an FAQ section. The web app and the extension ship faq.html next
 * to the app; the native apps open the hosted copy in the browser instead of
 * navigating their only WebView away from the app.
 */
export const faqUrl = (section = '') => `${isNative ? `${import.meta.env.VITE_APP_URL}/faq.html` : './faq.html'}${section ? `#${section}` : ''}`
