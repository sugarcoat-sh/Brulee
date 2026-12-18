import { randomId } from './derive'
import type { ManualMethodKind, OtpMethod } from './types'
import type { NewServiceInput } from './vault'

/** Draft state shared by the add-service form and the add-method dialog. */
export interface MethodDraft {
  username: string
  otpSecret: string
  /** Select values: '6' | '7' | '8'. */
  otpDigits: string
  /** Seconds, as a string ('30' unless a setup link says otherwise). */
  otpPeriod: string
  otpAlgorithm: OtpMethod['algorithm']
}

export const emptyDraft = (): MethodDraft => ({ username: '', otpSecret: '', otpDigits: '6', otpPeriod: '30', otpAlgorithm: 'SHA1' })

export function draftProblems(kinds: ManualMethodKind[], draft: MethodDraft) {
  const problems: string[] = []
  if (!kinds.length) problems.push('Pick at least one sign-in method')
  if (kinds.includes('otp') && !/^[A-Z2-7]{16,}=*$/.test(draft.otpSecret))
    problems.push('2FA setup key should be 16+ base32 characters')
  return problems
}

/** OTP seeds are returned in plaintext; the vault seals them as it stores them. */
export function buildMethods(kinds: ManualMethodKind[], draft: MethodDraft): NewServiceInput['methods'] {
  const createdAt = Date.now()
  return kinds.map((kind): NewServiceInput['methods'][number] => {
    switch (kind) {
      case 'password':
        return { id: randomId('m'), kind, username: draft.username.trim(), createdAt }
      case 'otp':
        return {
          id: randomId('m'),
          kind,
          account: draft.username.trim() || 'default',
          secret: draft.otpSecret.replace(/\s/g, ''),
          digits: Number(draft.otpDigits) || 6,
          period: Number(draft.otpPeriod) || 30,
          algorithm: draft.otpAlgorithm,
          createdAt,
        }
    }
  })
}
