function CrewSock({ color, transform }: { color: string; transform: string }) {
  return (
    <g transform={transform} strokeLinejoin="round">
      <path
        d="M34 5Q34 1 38 1H75Q79 1 79 5V84Q79 98 66 105L31 123C20 129 7 124 2 113S1 91 12 85L34 73Z"
        fill="#fff9e7" stroke="#173d35" strokeWidth="2.5"
      />
      <path d="M67 2H78V86Q77 97 65 104L30 122Q15 130 4 115Q16 119 28 112L56 97Q67 91 67 79Z" fill="#e0ddc9" />
      <path d="M35 10H78V18H35ZM35 22H78V27H35Z" fill={color} />
      <path d="M40 33V69M45 33V66M68 33V67M73 33V68" stroke="#d9d5c0" strokeWidth="1.5" strokeLinecap="round" />
      <path
        d="M56 56L49 49C44 43 52 37 56 43C60 37 68 43 63 49Z
          M78 73V85Q78 97 65 104Q52 95 58 84Q63 73 78 73Z
          M12 86Q34 91 30 122C20 128 7 123 3 112S3 91 12 86Z"
        fill={color}
      />
      <path d="M11 91Q29 96 25 119M75 78Q53 82 67 100" stroke="#fff9e7" opacity=".75" strokeDasharray="2 3" fill="none" />
    </g>
  );
}

export function SocksArt({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 180 160" fill="none">
      <g fill="#ffda7e">
        <path d="M22 29Q24 42 34 44Q24 46 22 59Q20 46 10 44Q20 42 22 29ZM159 94Q161 105 169 106Q161 108 159 119Q157 108 149 106Q157 105 159 94Z" />
        <circle cx="41" cy="17" r="2.5" />
        <circle cx="150" cy="15" r="3" />
        <circle cx="14" cy="135" r="3" />
      </g>
      <g stroke="#fff9e7" strokeWidth="2.5" strokeLinecap="round">
        <path d="M159 37V53M152 41L166 49M166 41L152 49M41 136V150M35 139L47 147M47 139L35 147" />
      </g>
      <CrewSock transform="translate(21 10) rotate(13 56 60)" color="#267b65" />
      <CrewSock transform="translate(63 19) rotate(-10 56 60)" color="#c8343b" />
    </svg>
  );
}
