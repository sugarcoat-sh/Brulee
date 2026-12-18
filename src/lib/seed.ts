import { randomBase32 } from './derive'
import type { OtpMethod, Service } from './types'
import { DEFAULT_ADVANCED } from './types'

/** A demo service before its secrets are sealed (see vault.addDemoData). */
export type PlainOtp = Omit<OtpMethod, 'secret'> & { secret: string }
export type PlainService = Omit<Service, 'notes' | 'methods'> & {
  notes: string
  methods: (Exclude<Service['methods'][number], OtpMethod> | PlainOtp)[]
}

const day = 86_400_000
const t = Date.now()

/** Demo services, added on request from Settings. */
export const SEED_SERVICES: PlainService[] = [
  {
    id: 'svc_github',
    name: 'GitHub',
    domain: 'github.com',
    favorite: true,
    notes: 'Recovery codes printed and stored in the fire safe.\nOrg: brulee-labs',
    methods: [
      { id: 'm_gh_pw', kind: 'password', username: 'demo-user', createdAt: t - 90 * day },
      { id: 'm_gh_otp', kind: 'otp', account: 'demo-user', secret: randomBase32(), digits: 6, period: 30, algorithm: 'SHA1', createdAt: t - 80 * day },
    ],
    advanced: { ...DEFAULT_ADVANCED },
    createdAt: t - 90 * day,
    updatedAt: t - 2 * day,
    lastUsedAt: t - 3600_000,
  },
  {
    id: 'svc_google',
    name: 'Google',
    domain: 'google.com',
    favorite: true,
    notes: '',
    methods: [
      { id: 'm_go_pw', kind: 'password', username: 'demo@example.com', createdAt: t - 200 * day },
    ],
    advanced: { ...DEFAULT_ADVANCED, preset: 'symbols', length: 24 },
    createdAt: t - 200 * day,
    updatedAt: t - 30 * day,
    lastUsedAt: t - 7200_000,
  },
  {
    id: 'svc_aws',
    name: 'AWS',
    domain: 'aws.amazon.com',
    favorite: false,
    notes: 'Root account — only for billing.\nAccount ID: 1234-5678-9012',
    methods: [
      { id: 'm_aws_pw', kind: 'password', username: 'ops@example.com', createdAt: t - 300 * day },
      { id: 'm_aws_otp', kind: 'otp', account: 'root', secret: randomBase32(), digits: 6, period: 30, algorithm: 'SHA1', createdAt: t - 300 * day },
    ],
    advanced: { ...DEFAULT_ADVANCED, length: 32, counter: 3 },
    createdAt: t - 300 * day,
    updatedAt: t - 10 * day,
  },
  {
    id: 'svc_cloudflare',
    name: 'Cloudflare',
    domain: 'cloudflare.com',
    favorite: false,
    notes: '',
    methods: [
      { id: 'm_cf_otp', kind: 'otp', account: 'ops@example.com', secret: randomBase32(), digits: 6, period: 30, algorithm: 'SHA1', createdAt: t - 50 * day },
      { id: 'm_cf_pw', kind: 'password', username: 'ops@example.com', createdAt: t - 50 * day },
    ],
    advanced: { ...DEFAULT_ADVANCED },
    createdAt: t - 50 * day,
    updatedAt: t - 50 * day,
  },
  {
    id: 'svc_bank',
    name: 'Westpac',
    domain: 'westpac.com.au',
    favorite: false,
    notes: 'Customer ID: 00000001\nPhone banking PIN is not stored here.',
    methods: [
      { id: 'm_bank_pw', kind: 'password', username: '00000001', createdAt: t - 400 * day },
    ],
    advanced: { ...DEFAULT_ADVANCED, length: 16 },
    createdAt: t - 400 * day,
    updatedAt: t - 40 * day,
  },
  {
    id: 'svc_linear',
    name: 'Linear',
    domain: 'linear.app',
    favorite: false,
    notes: '',
    methods: [
    ],
    advanced: { ...DEFAULT_ADVANCED },
    createdAt: t - 5 * day,
    updatedAt: t - 5 * day,
  },
  {
    id: 'svc_router',
    name: 'Home router',
    domain: '192.168.1.1',
    favorite: false,
    notes: 'Admin UI only reachable on LAN.\nWi-Fi guest network: brulee-guest',
    methods: [
      { id: 'm_rt_pw', kind: 'password', username: 'admin', createdAt: t - 600 * day },
    ],
    advanced: { ...DEFAULT_ADVANCED, preset: 'pin', length: 8 },
    createdAt: t - 600 * day,
    updatedAt: t - 600 * day,
  },
  {
    id: 'svc_discord',
    name: 'Discord',
    domain: 'discord.com',
    favorite: false,
    notes: '',
    methods: [
      { id: 'm_dc_pw', kind: 'password', username: 'demo-user', createdAt: t - 100 * day },
      { id: 'm_dc_otp', kind: 'otp', account: 'demo-user', secret: randomBase32(), digits: 6, period: 30, algorithm: 'SHA1', createdAt: t - 100 * day },
    ],
    advanced: { ...DEFAULT_ADVANCED },
    createdAt: t - 100 * day,
    updatedAt: t - 100 * day,
  },
]

/** Demo categories: names, search tags, and which demo services (by seed id) belong. */
export const SEED_CATEGORIES: { name: string, tags: string[], services: string[] }[] = [
  { name: 'Development', tags: ['dev', 'code', 'git', 'work'], services: ['svc_github', 'svc_linear'] },
  { name: 'Cloud', tags: ['hosting', 'infrastructure', 'dns', 'work'], services: ['svc_aws', 'svc_cloudflare'] },
  { name: 'Finance', tags: ['bank', 'money'], services: ['svc_bank'] },
  { name: 'Personal', tags: ['email', 'photos', 'storage'], services: ['svc_google', 'svc_discord'] },
  { name: 'Self-hosted', tags: ['local', 'homelab', 'network'], services: ['svc_router'] },
  { name: 'Social', tags: ['chat', 'friends'], services: ['svc_discord'] },
]
