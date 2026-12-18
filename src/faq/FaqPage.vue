<script setup lang="ts">
import { ArrowLeft, ChevronDown, Search } from '@lucide/vue'
import { computed, nextTick, onMounted, ref } from 'vue'

/**
 * The FAQ. Plain data so it can be searched; each section has an anchor the
 * app links to (#apps, #passwords, #import, #passkeys, #extension, #autofill,
 * #backup, #security); answers with an id (#get-android, #get-ios,
 * #get-extension) can be linked to directly.
 */
interface Item { q: string, a: string, id?: string }
interface Section { id: string, title: string, items: Item[] }

/* Download links set at build time (see src/lib/getApp.ts); until then the answers say how to get each one. */
const env = import.meta.env as Record<string, string | undefined>
const link = (url: string | undefined, label: string) => (url ? `<p><a href="${url}" ${/\.apk$/i.test(url) ? 'download="brulee.apk"' : 'target="_blank" rel="noopener"'}><strong>${label}</strong></a></p>` : '')
const afterInstall = '<p>Then open it and add your identity with the <strong>same username, master password and server</strong> as here: your services sync across. Identities aren’t copied between devices; they’re recreated from what you type.</p>'

const sections: Section[] = [
  {
    id: 'basics',
    title: 'The basics',
    items: [
      { q: 'How is Brulee different from other password managers?', a: '<p>Brulee doesn’t store your passwords. Each one is <strong>derived</strong> — calculated — from your master password and the website’s name, every time you need it. The same inputs always give the same password, on any device, with or without a server.</p><p>What Brulee does keep (the list of services, usernames, 2FA keys, notes, and which passkeys exist) is encrypted on your device before it’s synced.</p>' },
      { q: 'What’s an identity?', a: '<p>A username plus a master password. Each identity has its own services, its own sync server (or none) and its own lock. Use one for work and one for personal, for example. Two identities with the same master password still get separate keys for everything except site passwords.</p>' },
      { q: 'What does the sync server see?', a: '<p>A key derived from your identity (hashed again with a server secret) and an encrypted blob. Not your username, master password, passwords, 2FA keys or the names of your services. Every request is signed by your identity’s key, so nobody else can read or overwrite your data.</p>' },
      { q: 'I forgot my master password. Can you reset it?', a: '<p>No. Nobody can — that’s the point. Your passwords are calculated from it, so without it they can’t be produced. Write it down and keep it somewhere safe until you know it by heart.</p>' },
      { q: 'Can I change my master password?', a: '<p>Not yet. Changing it changes every password, so each site would need updating. For now: add a new identity with the new master password, then for each site sign in with the old identity’s password and change it to the new identity’s. Remove the old identity when you’re done.</p>' },
      { q: 'What if the server disappears?', a: '<p>Your passwords still work: they only need your master password. 2FA keys, notes and your service list live in the encrypted record, so keep a backup (Settings → your identity → Export backup), or point the identity at another server.</p>' },
    ],
  },
  {
    id: 'apps',
    title: 'Get the apps',
    items: [
      { q: 'Which app should I use?', a: '<p>All of them work from the same identity, so use whichever fits:</p><ul><li><strong>Phone</strong>: the Android or iPhone app fills passwords, 2FA codes and passkeys in other apps and in the browser. The web app can’t.</li><li><strong>Computer</strong>: the browser extension fills logins and handles passkeys on sites (Chrome, Edge, Brave and other Chromium browsers).</li><li><strong>Anywhere else</strong>: this web app. Add it to your home screen or install it from the address bar to use it offline.</li></ul><p>The web app suggests the right one under your services list (desktop: the sidebar). Hide the suggestion with ×; it stays in Settings.</p>' },
      { id: 'get-android', q: 'Install on Android', a: `${link(env.VITE_ANDROID_APP_URL, 'Download Brulee for Android')}<p>${env.VITE_ANDROID_APP_URL ? 'Open the downloaded file to install it. Android asks you to allow your browser to install apps the first time, and may warn that the app isn’t from the Play Store yet: choose <strong>Install anyway</strong>. Newer downloads install over the old one and keep your data.' : 'Brulee isn’t in the Play Store yet. Build the app with <code>scripts/android.sh assembleDebug</code> and install <code>android/app/build/outputs/apk/debug/app-debug.apk</code> (Android allows it once you let your browser or file manager install apps).'} Android 7 or later; autofill needs Android 8 and passkeys Android 14.</p>${afterInstall}<p>Then turn on autofill: see <a href="#autofill">Phone apps and autofill</a>.</p>` },
      { id: 'get-ios', q: 'Install on iPhone or iPad', a: `${link(env.VITE_IOS_APP_URL, 'Get Brulee for iPhone and iPad')}<p>${env.VITE_IOS_APP_URL ? 'iOS 15 or later; passkeys need iOS 17.' : 'Brulee isn’t in the App Store yet. It can be built from the <code>ios/</code> folder with Xcode on a Mac (see the README). Until then, use this web app: Share → <strong>Add to Home Screen</strong>.'}</p>${afterInstall}<p>Then turn on AutoFill: see <a href="#autofill">Phone apps and autofill</a>.</p>` },
      { id: 'get-extension', q: 'Install the browser extension', a: `${link(env.VITE_EXTENSION_URL, 'Add Brulee to your browser')}<p>${env.VITE_EXTENSION_URL ? 'Chrome, Edge, Brave and other Chromium browsers (version 116 or later).' : 'It isn’t in the Chrome Web Store yet. Build it with <code>npm run build:extension</code>, open <code>chrome://extensions</code>, turn on <strong>Developer mode</strong>, choose <strong>Load unpacked</strong> and pick the <code>dist-extension</code> folder.'}</p><p>Then click the Brulee icon in the toolbar (pin it from the puzzle-piece menu) and add your identity with the same username, master password and server as here. See <a href="#extension">Browser extension</a> for how filling and passkeys work.</p>` },
    ],
  },
  {
    id: 'passwords',
    title: 'Passwords',
    items: [
      { q: 'Why can’t I import passwords from my old password manager?', a: '<p>Because Brulee never stores passwords. Importing your old ones would mean keeping them — encrypted, synced, and one breach away from exposure — which is exactly what Brulee is designed not to do. It would also leave you with two kinds of passwords to reason about.</p><p>Instead, move sites over one at a time:</p><ol><li>Add the site in Brulee (it shows the new password immediately).</li><li>Sign in with your old password from your old manager.</li><li>Change the password on the site to the Brulee one.</li></ol><p>Start with the accounts that matter most (email first — it resets everything else). Keep your old manager until you’ve moved everything you need. 2FA codes <em>can</em> be imported: see <a href="#import">Moving your 2FA codes</a>.</p>' },
      { q: 'A site rejects the password Brulee made.', a: '<p>Open the service → Password rules. Pick a different character set (letters and numbers, with symbols, or a PIN) or a different length. Then change the password on the site again.</p>' },
      { q: 'I need a new password for one site (it was leaked, or the site forces a change).', a: '<p>Open the service → Password rules → increase the counter. That gives a completely new password for that site only.</p>' },
      { q: 'One account, several domains (live.com and outlook.com).', a: '<p>Set “Derive from” in the service’s password rules to the same name on each, so they share one password.</p>' },
      { q: 'I used the old hashpass.online.', a: '<p>Turn on “Legacy” in the service’s password rules: it reproduces hashpass.online’s passwords exactly from the same master password and service name.</p>' },
    ],
  },
  {
    id: 'import',
    title: 'Moving your 2FA codes',
    items: [
      { q: 'How do I import 2FA codes?', a: '<p>Settings → open the identity → <strong>Import 2FA codes</strong>. Scan QR codes, choose an export file, or paste text. You’ll see everything before it’s imported and can fix which website each code belongs to. Exports are read on your device; nothing is uploaded until the codes are encrypted into your identity.</p><p>Delete export files when you’re done: they contain your 2FA keys in a form anyone can use.</p>' },
      { q: 'Google Authenticator', a: '<ol><li>In Google Authenticator: menu → <strong>Transfer accounts</strong> → <strong>Export accounts</strong>, select the accounts.</li><li>In Brulee: Import 2FA codes → <strong>Scan QR codes</strong>, and scan each QR code it shows (large exports are split across several).</li></ol><p>On one phone? Screenshot each QR code, then use <strong>Choose image</strong> in the scanner. Delete the screenshots afterwards.</p>' },
      { q: 'Aegis', a: '<p>Aegis → Settings → Import &amp; Export → <strong>Export</strong> → Aegis (.json). Encrypted or not both work: Brulee asks for the export password. Then choose the file in Brulee.</p>' },
      { q: '2FAS', a: '<p>2FAS → Settings → <strong>2FAS Backup</strong> → Export to file. With or without a password. Choose the .2fas file in Brulee.</p>' },
      { q: 'Proton Authenticator', a: '<p>Settings → <strong>Export</strong> (with or without a password), then choose the .json file in Brulee.</p>' },
      { q: 'Ente Auth', a: '<p>Settings → Data → <strong>Export codes</strong> → plain text. Choose the .txt file in Brulee.</p>' },
      { q: 'andOTP', a: '<p>Backups → <strong>Backup (plain-text)</strong>, then choose the .json file. Encrypted andOTP backups aren’t supported: make a plain one.</p>' },
      { q: 'Bitwarden', a: '<p>Tools → Export vault → <strong>.json</strong> or <strong>.csv</strong> (not “encrypted”). Brulee takes the 2FA (TOTP) keys only; the passwords in the file are left out (see <a href="#passwords">why</a>). Delete the export afterwards — it contains every password in plain text.</p>' },
      { q: 'Apple Passwords / iCloud Keychain', a: '<p>Export a CSV file from the <strong>Passwords app on a Mac</strong> (File → Export All Passwords…); iPhone and iPad can’t export one. Choose it in Brulee: the verification codes (the OTPAuth column) are imported, the passwords aren’t. Delete the CSV afterwards — it contains every password in plain text.</p>' },
      { q: 'Authy, Microsoft Authenticator, 1Password, LastPass Authenticator', a: '<p>These apps don’t let you export 2FA keys. For each account: sign in to the site, turn two-factor authentication off and on again (or “change authenticator app”), and scan the new QR code with Brulee (add a service → 2FA code → scan). Keep the old app until every account is moved.</p>' },
      { q: 'Any other app, or one account', a: '<p>Anything that shows a QR code or an <code>otpauth://</code> link works: scan it, or paste the link (one per line for several).</p>' },
      { q: 'Some codes were “not imported”.', a: '<p>Brulee supports time-based codes (TOTP) with 6–8 digits — what nearly every site uses. Counter-based codes (HOTP), Steam Guard and MD5 codes are skipped and listed so you know which to keep in your old app.</p>' },
    ],
  },
  {
    id: 'passkeys',
    title: 'Passkeys',
    items: [
      { q: 'How do Brulee passkeys work?', a: '<p>Like its passwords: a Brulee passkey’s private key is never stored. When a site asks you to create a passkey and you choose Brulee, it picks a random number, puts it in the passkey’s ID (which the site keeps), and derives the key from your identity and that ID. Whenever the site asks you to sign in, Brulee rebuilds the key from the ID. Any device where that identity is open can sign in with it.</p>' },
      { q: 'Where can I use them?', a: '<ul><li><strong>Desktop browsers</strong> with the Brulee extension (Chrome, Edge, Brave and other Chromium browsers).</li><li><strong>Android 14+</strong>: Settings → Passwords, passkeys &amp; accounts → choose Brulee.</li><li><strong>iPhone/iPad (iOS 17+)</strong>: Settings → General → AutoFill &amp; Passwords → turn on Brulee.</li></ul><p>When the site offers “Create a passkey” or “Sign in with a passkey”, pick Brulee.</p>' },
      { q: 'Can I import passkeys from iCloud Keychain, Google Password Manager or 1Password?', a: '<p>No. Passkeys made by other apps have random private keys that would have to be stored, and Brulee only uses keys it can derive. Most sites allow several passkeys per account, so: sign in with the old passkey, add a new passkey from the site’s security settings choosing Brulee, and then remove the old one there.</p>' },
      { q: 'Can I export Brulee passkeys to another app?', a: '<p>Not today. You don’t need to back them up: your identity recreates them. If you leave Brulee, add new passkeys with your new app the same way as above.</p>' },
      { q: 'I removed a passkey in Brulee. Is it gone?', a: '<p>It’s removed from Brulee’s list, so it’s no longer offered for “sign in without a username”. The site still has it: remove it in the site’s security settings too. (Because the key is derived, Brulee could still answer if the site asks for that exact passkey by ID.)</p>' },
      { q: 'Does a passkey need my fingerprint or PIN?', a: '<p>Brulee vouches for you when the identity is unlocked. For the same protection as a device passkey, give the identity a PIN or biometric lock and a short auto-lock time.</p>' },
    ],
  },
  {
    id: 'extension',
    title: 'Browser extension',
    items: [
      { q: 'How do I install it?', a: '<p>See <a href="#get-extension">Install the browser extension</a>.</p>' },
      { q: 'How does filling work?', a: '<p>Click into a username or password field and Brulee shows the matching services under it. Pick one to fill. If the identity is locked, the list says so: click the Brulee toolbar icon, unlock it there, and try again.</p>' },
      { q: 'Passkeys in the extension', a: '<p>When a site asks to create or use a passkey, Brulee shows its own dialog over the page: pick the identity (to save) or the passkey (to sign in). <strong>Use another device</strong> hands the request to the browser instead — your phone, a security key, or the browser’s own passkeys. Brulee stays out of the way when it has nothing for the site, for passkeys offered in the browser’s autofill menu, and inside embedded frames.</p>' },
      { q: 'Importing 2FA codes from the extension', a: '<p>The toolbar popup closes when a file picker or camera prompt opens, so <strong>Import 2FA codes</strong> and <strong>Restore backup</strong> open Brulee in a full tab. Do them there.</p>' },
      { q: 'How long does it stay unlocked?', a: '<p>An identity you unlock in the extension stays open until its auto-lock time passes without use, you lock it, or you close the browser. Identities with no lock are always available.</p>' },
      { q: 'Firefox or Safari?', a: '<p>Not yet. On a Mac with Safari, use the iPhone/iPad app’s AutoFill on iOS, or the web app.</p>' },
    ],
  },
  {
    id: 'autofill',
    title: 'Phone apps and autofill',
    items: [
      { q: 'Turn on autofill on Android', a: '<p>In Brulee: Settings → Password autofill → <strong>Turn on</strong>, and pick Brulee. In Chrome 135 and later, also set Chrome → Settings → Autofill services → “Autofill using another service”.</p>' },
      { q: 'Turn on autofill on iPhone/iPad', a: '<p>Settings → General → AutoFill &amp; Passwords → turn on Brulee (iOS 18 asks from inside the app: Settings → Password autofill → Turn on).</p>' },
      { q: 'Why does autofill ask for my PIN or master password?', a: '<p>Autofill follows each identity’s lock. Identities with no lock fill straight away; PIN, biometric and master-password identities ask first.</p>' },
    ],
  },
  {
    id: 'backup',
    title: 'Backups',
    items: [
      { q: 'How do I back up?', a: '<p>Settings → open the identity → <strong>Export backup</strong>. The file is encrypted: it opens only with that identity’s username and master password. Your passwords don’t need backing up — they come from your master password.</p>' },
      { q: 'How do I restore a backup on a new device?', a: '<ol><li>Add the identity again with the <strong>same username and master password</strong> (choose “Local only” if you don’t want it synced).</li><li>Settings → open the identity → <strong>Restore backup</strong>, and choose the file.</li></ol><p>The backup is merged with what’s there; the newest version of each service wins.</p>' },
    ],
  },
  {
    id: 'security',
    title: 'Security',
    items: [
      { q: 'What if someone gets my phone or laptop?', a: '<p>Give identities a PIN, biometric or master-password lock and a short auto-lock time. Identities with no lock are only as safe as your device’s own lock.</p>' },
      { q: 'What if the server is hacked?', a: '<p>An attacker gets encrypted records and hashed keys. To read a record they’d need your username and master password; every guess at a master password costs an expensive (64 MiB) calculation. Use a long, unique master password.</p>' },
      { q: 'Has Brulee been audited?', a: '<p>No. This is a concept build: don’t rely on it as your only copy of anything important yet.</p>' },
    ],
  },
]

const query = ref('')
const open = ref<Set<string>>(new Set())
const strip = (html: string) => html.replace(/<[^>]+>/g, ' ')
const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q) return sections
  return sections
    .map(s => ({ ...s, items: s.items.filter(i => (i.q + strip(i.a)).toLowerCase().includes(q)) }))
    .filter(s => s.items.length)
})
const key = (s: Section, i: Item) => `${s.id}:${i.q}`
function toggle(k: string) {
  const next = new Set(open.value)
  if (next.has(k)) next.delete(k)
  else next.add(k)
  open.value = next
}

/**
 * #import opens that section's first answer; #get-android (an answer's own
 * id) opens that answer. In-page links do the same.
 */
async function goTo(hash: string) {
  const id = hash.slice(1)
  const section = sections.find(s => s.id === id || s.items.some(i => i.id === id))
  if (!section) return
  const item = section.items.find(i => i.id === id) ?? section.items[0]!
  open.value = new Set([...open.value, key(section, item)])
  await nextTick()
  document.getElementById(item.id ?? section.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
onMounted(() => {
  void goTo(location.hash)
  window.addEventListener('hashchange', () => void goTo(location.hash))
})
const canGoBack = history.length > 1
const goBack = () => history.back()
</script>

<template>
  <main class="mx-auto max-w-2xl px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-16">
    <header class="mb-6 space-y-4">
      <a v-if="canGoBack" href="#" class="inline-flex items-center gap-1 text-sm text-muted-foreground" @click.prevent="goBack"><ArrowLeft class="size-4" /> Back</a>
      <a v-else href="./" class="inline-flex items-center gap-1 text-sm text-muted-foreground"><ArrowLeft class="size-4" /> Brulee</a>
      <h1 class="text-3xl font-semibold tracking-tight">Questions &amp; answers</h1>
      <div class="relative">
        <Search class="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <input v-model="query" type="search" placeholder="Search the FAQ" class="h-11 w-full rounded-xl border bg-card pr-3 pl-9 text-base outline-none focus:ring-2 focus:ring-ring/50">
      </div>
      <nav v-if="!query" class="flex flex-wrap gap-1.5">
        <a v-for="s in sections" :key="s.id" :href="`#${s.id}`" class="rounded-full border px-3 py-1 text-xs text-muted-foreground hover:text-foreground">{{ s.title }}</a>
      </nav>
    </header>

    <section v-for="s in filtered" :id="s.id" :key="s.id" class="mb-8 scroll-mt-4">
      <h2 class="mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{{ s.title }}</h2>
      <div class="divide-y rounded-2xl border bg-card">
        <div v-for="item in s.items" :id="item.id" :key="item.q" class="scroll-mt-4">
          <button type="button" class="flex w-full items-center gap-3 px-4 py-3.5 text-left text-[15px] font-medium" :aria-expanded="open.has(key(s, item)) || !!query" @click="toggle(key(s, item))">
            <span class="flex-1">{{ item.q }}</span>
            <ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform" :class="(open.has(key(s, item)) || query) && 'rotate-180'" />
          </button>
          <!-- Answers are static strings written above, never user input. -->
          <div v-if="open.has(key(s, item)) || query" class="faq-answer px-4 pb-4 text-sm leading-relaxed text-muted-foreground" v-html="item.a" />
        </div>
      </div>
    </section>
    <p v-if="!filtered.length" class="text-sm text-muted-foreground">Nothing matches “{{ query }}”.</p>
  </main>
</template>

<style scoped>
.faq-answer :deep(p + p), .faq-answer :deep(p + ol), .faq-answer :deep(ol + p), .faq-answer :deep(p + ul), .faq-answer :deep(ul + p) { margin-top: .6em; }
.faq-answer :deep(ol) { list-style: decimal; padding-left: 1.25rem; }
.faq-answer :deep(ul) { list-style: disc; padding-left: 1.25rem; }
.faq-answer :deep(li + li) { margin-top: .25em; }
.faq-answer :deep(strong) { color: var(--foreground); font-weight: 600; }
.faq-answer :deep(a) { color: var(--foreground); text-decoration: underline; text-underline-offset: 2px; }
.faq-answer :deep(code) { font-family: 'Geist Mono Variable', monospace; font-size: .85em; }
</style>
