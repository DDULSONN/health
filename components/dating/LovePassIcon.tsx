// Keep the bar and plates legible at navigation size; highlights are for the ticket.
const heart = (
  <g transform="rotate(13 55 57)">
    <path fill="#9c163e" d="M53 91C46 85 16 65 16 43a21 21 0 0 1 37-14 21 21 0 0 1 37 14c0 22-30 42-37 48Z" />
    <path fill="#fb3c67" d="M53 86C46 80 16 60 16 38a21 21 0 0 1 37-14 21 21 0 0 1 37 14c0 22-30 42-37 48Z" />
    <path fill="#ff7996" d="M16 38a21 21 0 0 1 37-14 21 21 0 0 1 37 14c-4-16-25-22-37-8-11-14-32-10-37 8Z" />
    <path fill="none" stroke="#ffe7eb" strokeWidth="3" strokeLinecap="round" d="M24 37a13 13 0 0 1 8-11" />
  </g>
);

export default function LovePassIcon({ size = 22 }: { size?: number | "ticket" }) {
  const ticket = size === "ticket";
  const px = ticket ? 108 : size;
  return (
    <svg data-love-pass-icon="" aria-hidden="true" focusable="false" width={px} height={px}
      viewBox={ticket ? "0 0 108 108" : "14 10 84 86"}
      className={ticket ? "h-auto w-full max-w-28" : "shrink-0"}>
      {heart}
      <g fill="#fff" transform="rotate(13 55 57) rotate(-41 53 50)">
        <rect x="27" y={ticket ? 47 : 46} width="52" height={ticket ? 6 : 8} rx="3" />
        <rect x="32" y="42" width="5" height="16" rx="2" />
        <rect x="39" y="38" width="8" height="24" rx="3" />
        <rect x="59" y="38" width="8" height="24" rx="3" />
        <rect x="69" y="42" width="5" height="16" rx="2" />
      </g>
      {ticket ? (
        <>
          <path fill="#fff" d="M84 13q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11ZM19 70q1 7 7 8-6 1-7 8-1-7-7-8 6-1 7-8Z" />
          <circle cx="92" cy="75" r="2" fill="#ff95ac" />
        </>
      ) : null}
    </svg>
  );
}
