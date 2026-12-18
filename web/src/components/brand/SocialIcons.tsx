import { useId } from 'react'

export function TelegramAppIcon({ className = 'w-5 h-5' }: { className?: string }) {
  const gradId = `tg-app-grad-${useId().replace(/:/g, '')}`
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={gradId} x1="12" y1="0" x2="12" y2="24" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2AABEE" />
          <stop offset="100%" stopColor="#229ED9" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r="12" fill={`url(#${gradId})`} />
      <path
        d="M17.47 7.18c.15-.63-.24-.92-.72-.74L5.64 10.72c-.76.29-.75.72-.13.91l2.85.89 6.6-4.16c.31-.19.59-.09.36.12l-5.35 4.83-.2 2.95c.29 0 .42-.13.58-.29l1.39-1.35 2.89 2.13c.53.29.91.14 1.05-.49l1.78-9.08Z"
        fill="#FFFFFF"
      />
    </svg>
  )
}

export function XAppIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="12" fill="#0F172A" />
      <circle cx="12" cy="12" r="11.4" stroke="rgba(255,255,255,0.22)" strokeWidth="1.2" />
      <path
        d="M13.68 10.97 17.92 6.05h-1l-3.69 4.28-2.94-4.28H6.9l4.45 6.47L6.9 17.7h1l3.89-4.52 3.11 4.52h3.39l-4.61-6.73Zm-1.38 1.6-.45-.64L8.27 6.8h1.54l2.89 4.13.45.64 3.76 5.37h-1.54l-3.07-4.37Z"
        fill="#FFFFFF"
      />
    </svg>
  )
}
