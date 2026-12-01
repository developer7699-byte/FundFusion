import { api } from '@/lib/api'

/**
 * A saved INR payout method, as the engine returns it
 * (api/src/payment/payment-method.service.ts `PaymentMethodView`). Not the
 * order's frozen payee snapshot — that is a separate type.
 */
export type PaymentMethod = {
  id: string
  type: 'BANK' | 'UPI'
  label: string
  holderName: string
  accountNumber: string | null
  ifsc: string | null
  upiVpa: string | null
  isDefault: boolean
  createdAt: string
}

/** Exactly the engine's AddPaymentMethodDto fields. */
export type AddPaymentMethodInput = {
  type: 'BANK' | 'UPI'
  label: string
  holderName: string
  accountNumber?: string
  ifsc?: string
  upiVpa?: string
}

const BASE = '/wallet/payment-methods'

export const fetchPaymentMethods = () => api<PaymentMethod[]>(BASE)

export const addPaymentMethod = (input: AddPaymentMethodInput) =>
  api<PaymentMethod>(BASE, { method: 'POST', body: JSON.stringify(input) })

export const setDefaultPaymentMethod = (id: string) =>
  api<PaymentMethod>(`${BASE}/${id}/default`, { method: 'PATCH' })

export const deletePaymentMethod = (id: string) =>
  api<{ removed: boolean }>(`${BASE}/${id}`, { method: 'DELETE' })

/** Server-side UPI check (the API calls the verifier; the browser never does). */
export type UpiValidation = { valid: boolean; holderName: string | null; unavailable?: boolean }

export const validateUpi = (upiVpa: string) =>
  api<UpiValidation>(`${BASE}/validate-upi`, { method: 'POST', body: JSON.stringify({ upiVpa }) })

/** One-line display detail: the VPA, or a masked account + IFSC. */
export function methodDetails(m: PaymentMethod): string {
  if (m.type === 'UPI') return m.upiVpa ?? ''
  const last4 = (m.accountNumber ?? '').slice(-4)
  return `A/C ****${last4} (IFSC: ${m.ifsc ?? ''})`
}
