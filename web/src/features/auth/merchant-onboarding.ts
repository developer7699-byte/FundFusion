/**
 * Client-side marker for the "Become a merchant" onboarding journey across
 * /become-merchant -> /verify-otp -> /enrol -> /merchant/dashboard.
 *
 * The backend does not accept desk metadata on /auth/register, so the chosen
 * desk name is held in sessionStorage until TOTP enrolment passes the money
 * gate (PRD §9.1), at which point POST /v1/p2p/merchant/desk opens the desk.
 *
 * The optional PAN/Aadhaar prompt flag is purely presentational: closing or
 * completing it has no effect on merchant capabilities or desk status.
 */

const PENDING_KEY = 'nx.merchant.onboarding'
const SHOW_KYC_MODAL_KEY = 'nx.merchant.kycPrompt'

export type PendingMerchantOnboarding = {
  deskName: string
  displayName: string
}

export function startMerchantOnboarding(data: PendingMerchantOnboarding): void {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(data))
  } catch {
    // sessionStorage unavailable (e.g. strict privacy mode) — caller falls back to location state
  }
}

export function readMerchantOnboarding(): PendingMerchantOnboarding | null {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PendingMerchantOnboarding>
    if (typeof parsed.deskName === 'string' && parsed.deskName.trim()) {
      return {
        deskName: parsed.deskName.trim(),
        displayName: typeof parsed.displayName === 'string' ? parsed.displayName : '',
      }
    }
    return null
  } catch {
    return null
  }
}

export function clearMerchantOnboarding(): void {
  try {
    sessionStorage.removeItem(PENDING_KEY)
  } catch {
    // ignore
  }
}

export function queueMerchantKycModal(): void {
  try {
    sessionStorage.setItem(SHOW_KYC_MODAL_KEY, '1')
  } catch {
    // ignore
  }
}

export function shouldShowMerchantKycModal(): boolean {
  try {
    return sessionStorage.getItem(SHOW_KYC_MODAL_KEY) === '1'
  } catch {
    return false
  }
}

export function consumeMerchantKycModal(): void {
  try {
    sessionStorage.removeItem(SHOW_KYC_MODAL_KEY)
  } catch {
    // ignore
  }
}
