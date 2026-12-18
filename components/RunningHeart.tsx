export default function RunningHeart({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 280 155" aria-hidden="true" className={className ?? (compact ? "mx-auto w-32" : "mx-auto w-60 max-w-full")}>
      <ellipse cx="139" cy="142" rx="98" ry="6" fill="#f4d5c9" />
      <g stroke="#311e1a" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
        <path d="M75 61H36m29 11H23m53 11H49m175 15h32m-29 9h15" stroke="#ed8979" />
        <path d="M127 99q-7 35-39 22m58-15q26-32 40 20" strokeWidth="6" />
        <path d="M84 110q15 1 9 13c-4 9-32 9-28 0l11-18c2-2 7-1 8 5ZM186 119c8-2 28 4 25 12l-30 6q-8 1-6-13z" fill="#fffdf4" />
        <path d="m177 133 33-7m-143-6 8 6m11-16-7 7" />
        <path d="M110 60Q76 51 72 82" strokeWidth="5" />
        <path d="M73 78q-16-5-15 10c1 9 17 8 21 3 2-4 0-12-6-13Z" fill="#fffdf4" />
        <path d="M145 113Q64 77 90 34q20-30 53-4 30-31 54-2 27 34-52 85Z" fill="#f95358" />
        <path d="M86 39q59-4 114-18l6 15Q150 51 86 54z" fill="#fffdf4"/>
        <path d="m88 46 114-17" stroke="#fb797a" strokeWidth="3" />
        <path d="M145 61v5m31-9v5" strokeWidth="6" />
        <path d="M152 74q8 10 16-2M194 66q20 14 27-14" />
        <path d="M213 42c-2-11 18-10 17 0 5-2 9 5 3 9-12 9-23 2-20-9Z" fill="#fffdf4" />
        <path d="M52 14q1 12 10 13-9 1-10 13-1-12-10-13 9-1 10-13Zm190 45q2 12 10 13-8 1-10 13-1-12-10-13 9-1 10-13Z" fill="#ffce60" strokeWidth="2.5" />
      </g>
    </svg>
  );
}
