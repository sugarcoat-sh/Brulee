/**
 * Builds the Chrome extension into dist-extension/ (load it unpacked from
 * chrome://extensions, or zip the folder for the Web Store):
 *
 *   index.html, faq.html, assets/   the app, as the toolbar popup (mode "extension")
 *   background.js                  service worker (ES module)
 *   content.js, page.js            content script and page hook (classic scripts)
 *   manifest.json, icons/
 *
 *   npm run build:extension
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const out = `${root}dist-extension`
const alias = { '@core': `${root}core`, '@': `${root}src` }

await build({ root, mode: 'extension', build: { outDir: out, emptyOutDir: true } })

const scripts: { name: string, format: 'es' | 'iife' }[] = [
  { name: 'background', format: 'es' },
  { name: 'content', format: 'iife' },
  { name: 'page', format: 'iife' },
]
for (const { name, format } of scripts) {
  await build({
    root,
    configFile: false,
    mode: 'extension',
    logLevel: 'warn',
    resolve: { alias },
    publicDir: false,
    build: {
      outDir: out,
      emptyOutDir: false,
      target: 'es2022',
      minify: true,
      lib: { entry: `${root}extension/${name}.ts`, formats: [format], name: `brulee_${name}`, fileName: () => `${name}.js` },
    },
  })
}

const pkg = JSON.parse(readFileSync(`${root}package.json`, 'utf8')) as { version: string }
const manifest = JSON.parse(readFileSync(`${root}extension/manifest.json`, 'utf8')) as { version: string }
if (/^\d+(\.\d+){0,3}$/.test(pkg.version) && pkg.version !== '0.0.0') manifest.version = pkg.version
writeFileSync(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`)
mkdirSync(`${out}/icons`, { recursive: true })
for (const icon of ['brulee-192.png', 'brulee-512.png']) copyFileSync(`${root}public/icons/${icon}`, `${out}/icons/${icon}`)
console.log(`\nExtension built: ${out}\nLoad it at chrome://extensions → Developer mode → Load unpacked.`)
