export default function SajuArt() {
  return (
    <svg viewBox="0 0 168 160" aria-hidden="true" width="140" height="134">
      <defs>
        <clipPath id="arch"><path d="M15 143V81a69 69 0 1 1 138 0v62Z" /></clipPath>
        <linearGradient id="sky" x2="0" y2="1"><stop stopColor="#f4ddc7"/><stop offset=".9" stopColor="#fcf1df"/></linearGradient>
      </defs>
      <g clipPath="url(#arch)">
        <path fill="url(#sky)" d="M0 0h170v152H0z" />
        <circle cx="99" cy="62" r="28" fill="#dc6b52"/>
        <path fill="#f9edd8" d="M63 73h104v4H63zM80 66h77v2H80z" />
        <path fill="#bac4b0" d="M4 92Q30 73 57 93T162 74v80H0Z"/>
        <path fill="#739489" d="M0 87q30 2 61 22t101-18v66H0z"/>
        <path fill="#365b55" d="M0 151q48-32 75-30t92-18v54Z"/>
        <path fill="none" stroke="#faf3dc" strokeWidth="1.5" d="M1 127q40-18 73 1t103-4M1 133q40-18 73 1t103-4M1 139q40-18 73 1t103-4"/>
      </g>
      <path d="M8 143V81a76 76 0 0 1 152 0v62M5 149h158" fill="none" stroke="#bba17a"/>
      <g fill="none" stroke="#36372f" strokeWidth="1.8" strokeLinecap="round"><path d="M37 54q8-3 14 4 0-8 9-11M52 39q6 0 9 5 2-6 8-7"/></g>
    </svg>
  );
}
