/**
 * The vault: services from every open identity, each owned by exactly one.
 * Passwords are never stored; they're derived from the owner's I (or, for
 * legacy services, its master). 2FA seeds and notes are stored sealed under
 * the owner's per-secret keys and only opened on use.
 */
import { computed, reactive, ref, toRaw } from 'vue'
import type { Sealed } from '@core/record'
import { openSecret, sealSecret } from '@core/record'
import { normalizeDomain } from './brand'
import { derivationName, randomId, totp, v1Password } from './derive'
import { openIdentities } from './identities'
import { deriveLegacy } from './kdf'
import { SEED_CATEGORIES, SEED_SERVICES } from './seed'
import { identities, metaOf, records, secrets } from './store'
import { markDirty } from './sync'
import type { AuthMethod, Category, MethodKind, OtpMethod, Service, ServiceAdvanced, VaultFilter } from './types'
import { DEFAULT_ADVANCED } from './types'

const query = ref('')
const filter = ref<VaultFilter>('all')
/** Show one identity's services only (null: all open identities). */
const identityFilter = ref<string | null>(null)
/** Show one category's services only (a CategoryGroup key; null: any). */
const categoryFilter = ref<string | null>(null)

const unlocked = computed(() => openIdentities.value.length > 0)

/** Every open service, with the id of the identity that owns it. */
const owned = computed(() => {
  const list: { service: Service, owner: string }[] = []
  for (const meta of identities.value) {
    const record = records[meta.id]
    if (record) for (const service of Object.values(record.items)) list.push({ service, owner: meta.id })
  }
  return list
})
const owners = computed(() => new Map(owned.value.map(o => [o.service.id, o.owner])))
const services = computed(() => owned.value.map(o => o.service))

const ownerOf = (serviceId: string) => owners.value.get(serviceId)
const identityOf = (service: Pick<Service, 'id'>) => metaOf(ownerOf(service.id) ?? '')

function byId(id: string) {
  const owner = ownerOf(id)
  return owner ? records[owner]?.items[id] : undefined
}

/* ---- categories ---- */

/**
 * Categories live in each identity's record, so a service only points at its
 * own identity's categories. The UI treats same-named categories (any case)
 * across open identities as one: a group.
 */
export interface CategoryGroup {
  /** Lowercased name. */
  key: string
  name: string
  /** Union of every member's tags. */
  tags: string[]
  members: { owner: string, id: string }[]
}

export const categoryKey = (name: string) => name.trim().toLowerCase()
export const normalizeTag = (tag: string) => tag.trim().replace(/^#+/, '').trim().toLowerCase()
const uniqueTags = (tags: string[]) => [...new Set(tags.map(normalizeTag).filter(Boolean))]

const categoryGroups = computed(() => {
  const groups = new Map<string, CategoryGroup>()
  for (const meta of identities.value) {
    for (const c of Object.values(records[meta.id]?.categories ?? {})) {
      const key = categoryKey(c.name)
      let group = groups.get(key)
      if (!group) groups.set(key, group = { key, name: c.name, tags: [], members: [] })
      group.members.push({ owner: meta.id, id: c.id })
      for (const t of c.tags) if (!group.tags.includes(t)) group.tags.push(t)
    }
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name))
})
const groupByKey = computed(() => new Map(categoryGroups.value.map(g => [g.key, g])))
const groupOf = (key: string) => groupByKey.value.get(key)

/** The groups a service belongs to (dangling ids are skipped). */
function categoriesOf(service: Service): CategoryGroup[] {
  const owner = ownerOf(service.id)
  const own = owner ? records[owner]?.categories : undefined
  if (!own || !service.categories?.length) return []
  const out: CategoryGroup[] = []
  for (const id of service.categories) {
    const c = own[id]
    const group = c && groupByKey.value.get(categoryKey(c.name))
    if (group && !out.includes(group)) out.push(group)
  }
  return out
}

function matches(service: Service, q: string) {
  if (!q) return true
  const needle = q.toLowerCase()
  return service.name.toLowerCase().includes(needle)
    || service.domain.includes(needle)
    || service.methods.some(m => ('username' in m ? m.username : m.account).toLowerCase().includes(needle))
    || categoriesOf(service).some(g => g.key.includes(needle) || g.tags.some(t => t.includes(needle)))
}

const inScope = computed(() => (identityFilter.value ? owned.value.filter(o => o.owner === identityFilter.value).map(o => o.service) : services.value))

const visible = computed(() => {
  const q = query.value.trim()
  const category = categoryFilter.value
  return inScope.value
    .filter(s => matches(s, q))
    .filter(s => !category || categoriesOf(s).some(g => g.key === category))
    .filter((s) => {
      if (filter.value === 'all') return true
      if (filter.value === 'favorites') return s.favorite
      return s.methods.some(m => m.kind === filter.value)
    })
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || a.name.localeCompare(b.name))
})

const counts = computed(() => {
  const all = inScope.value
  const has = (k: MethodKind) => all.filter(s => s.methods.some(m => m.kind === k)).length
  return {
    all: all.length,
    favorites: all.filter(s => s.favorite).length,
    password: has('password'),
    otp: has('otp'),
    passkey: has('passkey'),
  } satisfies Record<VaultFilter, number>
})

/** Services per category group (key → count), within the identity scope. */
const categoryCounts = computed(() => {
  const out: Record<string, number> = {}
  for (const s of inScope.value) for (const g of categoriesOf(s)) out[g.key] = (out[g.key] ?? 0) + 1
  return out
})

function touch(service: Service) {
  service.updatedAt = Date.now()
  const owner = ownerOf(service.id)
  if (owner) markDirty(owner)
}

/* ---- secrets ---- */

function secretsOf(identityId: string) {
  const s = secrets.get(identityId)
  if (!s) throw new Error('That identity is locked.')
  return s
}

const seal = (identityId: string, scope: string, value: string) => {
  const s = secretsOf(identityId)
  return sealSecret(s.I, s.username, scope, value)
}

/** Opened secrets, cached until lock (opening is cheap but codes tick every second). */
const opened = new Map<string, string>()
function open(identityId: string, scope: string, sealed: Sealed) {
  const hit = opened.get(sealed.$sealed)
  if (hit !== undefined) return hit
  const s = secretsOf(identityId)
  const value = openSecret(s.I, s.username, scope, sealed)
  opened.set(sealed.$sealed, value)
  return value
}

const notesScope = (serviceId: string) => `${serviceId}/notes`
const methodScope = (serviceId: string, methodId: string) => `${serviceId}/${methodId}`

function notesFor(service: Service) {
  const owner = ownerOf(service.id)
  return owner && service.notes ? open(owner, notesScope(service.id), service.notes) : ''
}

function setNotes(id: string, text: string) {
  const service = byId(id)
  const owner = ownerOf(id)
  if (!service || !owner) return
  service.notes = text.trim() ? seal(owner, notesScope(id), text) : null
  touch(service)
}

function otpSecret(serviceId: string, method: OtpMethod) {
  const owner = ownerOf(serviceId)
  return owner ? open(owner, methodScope(serviceId, method.id), method.secret) : ''
}

type PlainOtp = Omit<OtpMethod, 'secret'> & { secret: string }

function sealMethods(identityId: string, serviceId: string, methods: (AuthMethod | PlainOtp)[]): AuthMethod[] {
  return methods.map(m => (m.kind === 'otp' && typeof m.secret === 'string'
    ? { ...m, secret: seal(identityId, methodScope(serviceId, m.id), m.secret) }
    : m as AuthMethod))
}

/* ---- mutations ---- */

export interface NewServiceInput {
  domain: string
  name: string
  /** OTP methods may carry their plaintext seed; it's sealed here. */
  methods: (AuthMethod | PlainOtp)[]
  notes?: string
  advanced?: Partial<ServiceAdvanced>
  /** Category names; unknown ones are created. */
  categories?: string[]
}

function addService(input: NewServiceInput, identityId: string) {
  const record = records[identityId]
  if (!record) throw new Error('That identity is locked.')
  const now = Date.now()
  const id = randomId('svc')
  record.items[id] = {
    id,
    name: input.name.trim() || input.domain,
    domain: normalizeDomain(input.domain),
    favorite: false,
    categories: (input.categories ?? []).filter(n => n.trim()).map(n => ensureCategory(identityId, n)),
    notes: input.notes?.trim() ? seal(identityId, notesScope(id), input.notes) : null,
    methods: sealMethods(identityId, id, input.methods),
    advanced: { ...DEFAULT_ADVANCED, ...input.advanced },
    createdAt: now,
    updatedAt: now,
  }
  markDirty(identityId)
  return record.items[id]!
}

function updateService(id: string, patch: Partial<Omit<Service, 'id' | 'notes'>>) {
  const service = byId(id)
  if (!service) return
  Object.assign(service, patch)
  touch(service)
}

function updateAdvanced(id: string, patch: Partial<ServiceAdvanced>) {
  const service = byId(id)
  if (!service) return
  service.advanced = { ...service.advanced, ...patch }
  touch(service)
}

function removeService(id: string) {
  const owner = ownerOf(id)
  const service = byId(id)
  const record = owner ? records[owner] : undefined
  if (!service || !record || !owner) return null
  const index = visible.value.findIndex(s => s.id === id)
  const snapshot = structuredClone(toRaw(service))
  delete record.items[id]
  record.deleted[id] = Date.now()
  markDirty(owner)
  return { service: snapshot, index, owner }
}

function restoreService(removed: { service: Service, owner: string }) {
  const record = records[removed.owner]
  if (!record) return
  delete record.deleted[removed.service.id]
  record.items[removed.service.id] = { ...removed.service, updatedAt: Date.now() }
  markDirty(removed.owner)
}

/**
 * Moves a service to another identity. Its password changes (different I),
 * so the caller must tell the user to update it on the site. Secrets are
 * re-sealed under the new owner's keys; the old copy is tombstoned.
 */
function moveService(id: string, targetIdentityId: string) {
  const owner = ownerOf(id)
  const service = byId(id)
  const target = records[targetIdentityId]
  if (!owner || !service || !target || owner === targetIdentityId) return null
  const notes = notesFor(service)
  const categoryNames = categoriesOf(service).map(g => g.name)
  const methods = service.methods.map(m => (m.kind === 'otp' ? { ...structuredClone(toRaw(m)), secret: otpSecret(id, m) } : structuredClone(toRaw(m))))
  const removed = removeService(id)!
  const moved: Service = {
    ...removed.service,
    notes: notes ? seal(targetIdentityId, notesScope(id), notes) : null,
    methods: sealMethods(targetIdentityId, id, methods),
    categories: categoryNames.map(n => ensureCategory(targetIdentityId, n)),
    updatedAt: Date.now(),
  }
  delete target.deleted[id]
  target.items[id] = moved
  markDirty(targetIdentityId)
  return target.items[id]
}

function toggleFavorite(id: string) {
  const service = byId(id)
  if (!service) return
  service.favorite = !service.favorite
  touch(service)
}

function addMethod(id: string, method: AuthMethod | PlainOtp) {
  const service = byId(id)
  const owner = ownerOf(id)
  if (!service || !owner) return
  service.methods.push(...sealMethods(owner, id, [method]))
  touch(service)
}

function updateMethod(id: string, methodId: string, patch: Partial<AuthMethod>) {
  const method = byId(id)?.methods.find(m => m.id === methodId)
  if (!method) return
  Object.assign(method, patch)
  touch(byId(id)!)
}

function removeMethod(id: string, methodId: string) {
  const service = byId(id)
  if (!service) return
  service.methods = service.methods.filter(m => m.id !== methodId)
  touch(service)
}

/** Local only: not worth a sync round trip. */
function markUsed(id: string) {
  const service = byId(id)
  if (service) service.lastUsedAt = Date.now()
}

/* ---- category mutations ---- */

/** The id of the category named `name` in an identity's record, creating it (with the group's tags) if needed. */
function ensureCategory(identityId: string, name: string, tags?: string[]) {
  const record = records[identityId]
  if (!record) throw new Error('That identity is locked.')
  const categories = (record.categories ??= {})
  const key = categoryKey(name)
  const existing = Object.values(categories).find(c => categoryKey(c.name) === key)
  if (existing) return existing.id
  const group = groupOf(key)
  const id = randomId('cat')
  delete record.deleted[id]
  categories[id] = { id, name: group?.name ?? name.trim(), tags: uniqueTags(tags ?? group?.tags ?? []), updatedAt: Date.now() }
  markDirty(identityId)
  return id
}

/** Sets a service's categories by name; unknown names become new categories. */
function setServiceCategories(serviceId: string, names: string[]) {
  const service = byId(serviceId)
  const owner = ownerOf(serviceId)
  if (!service || !owner) return
  const wanted = [...new Map(names.filter(n => n.trim()).map(n => [categoryKey(n), n])).values()]
  service.categories = wanted.map(n => ensureCategory(owner, n))
  touch(service)
}

export type CategoryInput = { name: string, tags: string[] }

/**
 * Creates a category (key null) or renames / retags every member of a group.
 * New categories go to the identity being viewed, else every open identity.
 * Returns the group's key, or an error message.
 */
function saveCategory(key: string | null, input: CategoryInput): { ok: true, key: string } | { ok: false, message: string } {
  const name = input.name.trim().replace(/\s+/g, ' ')
  if (!name) return { ok: false, message: 'Give the category a name.' }
  const nextKey = categoryKey(name)
  if (nextKey !== key && groupOf(nextKey)) return { ok: false, message: `“${name}” already exists.` }
  const tags = uniqueTags(input.tags)
  const now = Date.now()
  if (key === null) {
    const targets = identityFilter.value ? [identityFilter.value] : openIdentities.value.map(i => i.id)
    if (!targets.length) return { ok: false, message: 'Unlock an identity first.' }
    for (const owner of targets) ensureCategory(owner, name, tags)
    return { ok: true, key: nextKey }
  }
  const group = groupOf(key)
  if (!group) return { ok: false, message: 'That category no longer exists.' }
  for (const { owner, id } of group.members) {
    const category = records[owner]?.categories?.[id]
    if (!category) continue
    Object.assign(category, { name, tags, updatedAt: now })
    markDirty(owner)
  }
  if (categoryFilter.value === key) categoryFilter.value = nextKey
  return { ok: true, key: nextKey }
}

export interface RemovedCategory {
  categories: { owner: string, category: Category }[]
  services: { serviceId: string, categoryId: string }[]
}

/** Deletes a group from every open identity and unassigns it from its services. */
function removeCategory(key: string): RemovedCategory | null {
  const group = groupOf(key)
  if (!group) return null
  const removed: RemovedCategory = { categories: [], services: [] }
  const now = Date.now()
  for (const { owner, id } of group.members) {
    const record = records[owner]
    const category = record?.categories?.[id]
    if (!record || !category) continue
    removed.categories.push({ owner, category: structuredClone(toRaw(category)) })
    delete record.categories![id]
    record.deleted[id] = now
    for (const service of Object.values(record.items)) {
      if (!service.categories?.includes(id)) continue
      service.categories = service.categories.filter(c => c !== id)
      removed.services.push({ serviceId: service.id, categoryId: id })
      service.updatedAt = now
    }
    markDirty(owner)
  }
  if (categoryFilter.value === key) categoryFilter.value = null
  return removed
}

function restoreCategory(removed: RemovedCategory) {
  const now = Date.now()
  for (const { owner, category } of removed.categories) {
    const record = records[owner]
    if (!record) continue
    delete record.deleted[category.id]
    ;(record.categories ??= {})[category.id] = { ...category, updatedAt: now }
    markDirty(owner)
  }
  for (const { serviceId, categoryId } of removed.services) {
    const service = byId(serviceId)
    if (!service || service.categories?.includes(categoryId)) continue
    service.categories = [...(service.categories ?? []), categoryId]
    touch(service)
  }
}

/* ---- passwords ---- */

/** Legacy results by identity + name, filled in by the worker (65,536 SHA-256 rounds). */
const legacyCache = reactive(new Map<string, string>())
const legacyJobs = new Map<string, Promise<string>>()

function legacyPassword(identityId: string, name: string): Promise<string> {
  const s = secrets.get(identityId)
  if (!s) return Promise.reject(new Error('That identity is locked.'))
  const key = `${identityId}\n${name}`
  const cached = legacyCache.get(key)
  if (cached) return Promise.resolve(cached)
  let job = legacyJobs.get(key)
  if (!job) {
    job = deriveLegacy(s.master, name).then((pw) => {
      if (secrets.get(identityId) === s) legacyCache.set(key, pw)
      return pw
    }).finally(() => legacyJobs.delete(key))
    legacyJobs.set(key, job)
  }
  return job
}

type PasswordInput = Pick<Service, 'domain' | 'advanced'> & { id?: string }

/** The identity a password is derived under: the service's owner, or the given one (forms). */
const ownerFor = (service: PasswordInput, identityId?: string | null) => identityId ?? (service.id ? ownerOf(service.id) : undefined)

/** The password for display. Legacy ones are '' until the worker finishes. */
function passwordFor(service: PasswordInput, identityId?: string | null) {
  const owner = ownerFor(service, identityId)
  const s = owner ? secrets.get(owner) : undefined
  if (!owner || !s) return ''
  if (!service.advanced.legacy) return v1Password(s.I, service)
  const name = derivationName(service)
  const cached = legacyCache.get(`${owner}\n${name}`)
  if (cached === undefined) void legacyPassword(owner, name).catch(() => {})
  return cached ?? ''
}

/** The password for copying: a string, or a promise while legacy derives. */
function passwordAsync(service: PasswordInput, identityId?: string | null): string | Promise<string> {
  const owner = ownerFor(service, identityId)
  if (!service.advanced.legacy || !owner) return passwordFor(service, identityId)
  return legacyPassword(owner, derivationName(service))
}

function firstOf<K extends MethodKind>(service: Service, kind: K) {
  return service.methods.find(m => m.kind === kind) as Extract<AuthMethod, { kind: K }> | undefined
}

/** Finds the owning service of an OTP method (methods don't know their service). */
const serviceOfMethod = (method: OtpMethod) => services.value.find(s => s.methods.some(m => m.id === method.id))

function codeFor(method: OtpMethod, now = Date.now()) {
  const service = serviceOfMethod(method)
  if (!service) return ''
  try {
    return totp(otpSecret(service.id, method), method, now)
  }
  catch {
    return ''
  }
}

function addDemoData(identityId: string) {
  const record = records[identityId]
  if (!record) return
  const now = Date.now()
  const demoCategories = SEED_CATEGORIES.map(c => ({ ...c, id: ensureCategory(identityId, c.name, c.tags) }))
  for (const demo of structuredClone(SEED_SERVICES)) {
    const id = randomId('svc')
    record.items[id] = {
      ...demo,
      id,
      categories: demoCategories.filter(c => c.services.includes(demo.id)).map(c => c.id),
      notes: demo.notes ? seal(identityId, notesScope(id), demo.notes) : null,
      methods: sealMethods(identityId, id, demo.methods),
      updatedAt: now,
    }
  }
  markDirty(identityId)
}

/** Forgets cached decrypted values (call after locking anything). */
function forgetCaches() {
  query.value = ''
  opened.clear()
  legacyCache.clear()
  if (identityFilter.value && !(identityFilter.value in records)) identityFilter.value = null
  if (categoryFilter.value && !groupOf(categoryFilter.value)) categoryFilter.value = null
}

export function useVault() {
  return {
    services,
    visible,
    counts,
    query,
    filter,
    identityFilter,
    categoryFilter,
    categoryGroups,
    categoryCounts,
    categoriesOf,
    groupOf,
    setServiceCategories,
    saveCategory,
    removeCategory,
    restoreCategory,
    unlocked,
    byId,
    ownerOf,
    identityOf,
    addService,
    updateService,
    updateAdvanced,
    removeService,
    restoreService,
    moveService,
    toggleFavorite,
    addMethod,
    updateMethod,
    removeMethod,
    markUsed,
    notesFor,
    setNotes,
    otpSecret,
    passwordFor,
    passwordAsync,
    firstOf,
    codeFor,
    addDemoData,
    forgetCaches,
  }
}
