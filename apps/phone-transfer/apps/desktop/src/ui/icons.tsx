export function PhoneIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M9 2.75h6A2.25 2.25 0 0 1 17.25 5v14A2.25 2.25 0 0 1 15 21.25H9A2.25 2.25 0 0 1 6.75 19V5A2.25 2.25 0 0 1 9 2.75Z"
        stroke="rgba(100,116,139,0.9)"
        strokeWidth="1.6"
      />
      <path d="M10 6h4" stroke="rgba(100,116,139,0.9)" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M12 18.25h.01" stroke="rgba(2,132,199,0.95)" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export function SmartphoneIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id="pt_phone_frame" x1="18" y1="6" x2="46" y2="58" gradientUnits="userSpaceOnUse">
          <stop stopColor="rgba(148,163,184,0.75)" />
          <stop offset="1" stopColor="rgba(100,116,139,0.55)" />
        </linearGradient>
        <linearGradient id="pt_phone_screen" x1="22" y1="12" x2="42" y2="46" gradientUnits="userSpaceOnUse">
          <stop stopColor="rgba(248,250,252,1)" />
          <stop offset="1" stopColor="rgba(241,245,249,1)" />
        </linearGradient>
        <linearGradient id="pt_phone_accent" x1="24" y1="20" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop stopColor="rgba(14,165,233,0.95)" />
          <stop offset="1" stopColor="rgba(2,132,199,0.75)" />
        </linearGradient>
      </defs>

      <rect x="18" y="6" width="28" height="52" rx="8" fill="rgba(255,255,255,0.9)" stroke="url(#pt_phone_frame)" strokeWidth="2" />
      <rect x="22.5" y="12" width="19" height="34" rx="3.5" fill="url(#pt_phone_screen)" stroke="rgba(148,163,184,0.55)" strokeWidth="1.5" />
      <path d="M29 10.5h6" stroke="rgba(100,116,139,0.5)" strokeWidth="2" strokeLinecap="round" />
      <path d="M28 51.5h8" stroke="rgba(100,116,139,0.65)" strokeWidth="2" strokeLinecap="round" />

      <path d="M26.5 27c3.8-4.6 11.2-4.6 15 0" stroke="url(#pt_phone_accent)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M26.5 33.5c3.8-4.6 11.2-4.6 15 0" stroke="rgba(2,132,199,0.55)" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M32 39.5h.01" stroke="rgba(2,132,199,0.95)" strokeWidth="5" strokeLinecap="round" />

      <path d="M24 15c7 0 7 28 0 28" stroke="rgba(148,163,184,0.25)" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"
        stroke="rgba(100,116,139,0.9)"
        strokeWidth="1.8"
      />
      <path
        d="M19.4 13.2c.04-.4.04-.8 0-1.2l1.6-1.2a.7.7 0 0 0 .17-.9l-1.5-2.6a.7.7 0 0 0-.86-.3l-1.9.8c-.6-.5-1.2-.9-1.9-1.1l-.3-2a.7.7 0 0 0-.7-.6H10a.7.7 0 0 0-.7.6l-.3 2c-.7.2-1.3.6-1.9 1.1l-1.9-.8a.7.7 0 0 0-.86.3L2.9 8.9a.7.7 0 0 0 .17.9L4.7 11c-.04.4-.04.8 0 1.2l-1.6 1.2a.7.7 0 0 0-.17.9l1.5 2.6c.18.3.54.42.86.3l1.9-.8c.6.5 1.2.9 1.9 1.1l.3 2c.06.34.35.6.7.6h3c.35 0 .64-.26.7-.6l.3-2c.7-.2 1.3-.6 1.9-1.1l1.9.8c.32.12.68 0 .86-.3l1.5-2.6a.7.7 0 0 0-.17-.9l-1.6-1.2Z"
        stroke="rgba(100,116,139,0.9)"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function LogoMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.75c5.1 0 9.25 4.15 9.25 9.25S17.1 21.25 12 21.25 2.75 17.1 2.75 12 6.9 2.75 12 2.75Z"
        stroke="rgba(100,116,139,0.55)"
        strokeWidth="1.5"
      />
      <path
        d="M8.5 12.25h7.5m0 0-2.5-2.5m2.5 2.5-2.5 2.5"
        stroke="rgba(2,132,199,0.95)"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
