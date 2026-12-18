import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import type { Plugin } from 'vite'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * Strict CSP (rule 9), production builds only: Vite's dev server injects
 * inline scripts. 'wasm-unsafe-eval' is for Argon2 (hash-wasm); connect-src
 * allows any https sync server because servers are user-chosen.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self' https: http://localhost:* http://127.0.0.1:*",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const csp = (): Plugin => ({
  name: 'brulee-csp',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', 'content': CSP }, injectTo: 'head-prepend' }],
})

const noPwa = (): Plugin => ({
  name: 'brulee-no-pwa',
  resolveId: id => (id === 'virtual:pwa-register' ? '\0no-pwa' : null),
  load: id => (id === '\0no-pwa' ? 'export const registerSW = () => async () => {}' : null),
})

/**
 * The dev server sends .apk files with no content type; Android's browser
 * needs application/vnd.android.package-archive to offer to install the
 * download (npm run build:apk puts it in public/downloads/).
 */
const apkType = (): Plugin => ({
  name: 'brulee-apk-type',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (/^\/downloads\/[\w.-]+\.apk$/i.test(req.url?.split('?')[0] ?? '')) {
        const write = res.writeHead.bind(res)
        res.writeHead = ((code: number, ...rest: unknown[]) => {
          res.setHeader('Content-Type', 'application/vnd.android.package-archive')
          const headers = rest.find(r => r && typeof r === 'object') as Record<string, unknown> | undefined
          if (headers) for (const k of Object.keys(headers)) if (k.toLowerCase() === 'content-type') delete headers[k]
          return write(code, ...(rest as []))
        }) as typeof res.writeHead
      }
      next()
    })
  },
})

// The client signs the original Host header. Preserve it during local proxying.
const proxy = { '/v1': { target: process.env.BRULEE_API ?? 'http://127.0.0.1:3000', changeOrigin: false } }

// GitHub Pages returns the project path or an empty path for a root domain.
const webBase = (process.env.PAGES_BASE_PATH ?? '').replace(/\/+$/, '') + '/'

export default defineConfig(({ mode }) => ({
  // The extension loads from chrome-extension://<id>/index.html: relative paths.
  base: mode === 'extension' ? './' : webBase,
  build: {
    target: 'es2022',
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), faq: fileURLToPath(new URL('./faq.html', import.meta.url)) } },
  },
  worker: { format: 'es' },
  plugins: [
    csp(),
    apkType(),
    vue(),
    tailwindcss(),
    // Extensions can't register a page service worker: no PWA, and its
    // register module becomes a no-op (main.ts never calls it there anyway).
    mode === 'extension' && noPwa(),
    mode !== 'extension' && VitePWA({
      registerType: 'prompt',
      manifestFilename: 'app.webmanifest',
      includeAssets: ['apple-touch-icon.png', 'apple-touch-icon-precomposed.png'],
      manifest: {
        id: webBase,
        name: 'Brulee',
        short_name: 'Brulee',
        description: 'Stateless password, 2FA and passkey manager. Local-first, end-to-end encrypted sync.',
        theme_color: '#09090b',
        background_color: '#09090b',
        display: 'standalone',
        orientation: 'any',
        start_url: webBase,
        scope: webBase,
        categories: ['security', 'productivity', 'utilities'],
        icons: [
          { src: webBase + 'icons/brulee-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: webBase + 'icons/brulee-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: webBase + 'icons/brulee-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          // PNG only: iOS can't use an SVG home-screen icon, and a sizes:"any"
          // SVG can win its size comparison, leaving the letter placeholder.
          { src: webBase + 'icons/brulee-touch-180.png', sizes: '180x180', type: 'image/png', purpose: 'any' },
        ],
        shortcuts: [
          { name: 'New service', url: webBase + '?action=new', icons: [{ src: webBase + 'icons/brulee-192.png', sizes: '192x192' }] },
        ],
      },
      workbox: {
        // The whole app shell is precached: the vault must open with no network.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: webBase + 'index.html',
        // Downloads (the Android APK) are real files, not app routes.
        navigateFallbackDenylist: [/\/faq\.html(?:\?|$)/, /\/downloads\//],
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      '@core': fileURLToPath(new URL('./core', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Local fallback when VITE_BASE_API_URL is unset.
  server: { host: true, port: 5173, strictPort: true, allowedHosts: [loadEnv(mode, process.cwd(), 'BRULEE_DEV_HOST').BRULEE_DEV_HOST].filter(Boolean), proxy },
  preview: { proxy },
}))
