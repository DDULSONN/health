/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');

const bannerImport = 'import { SocksBanner } from "@/components/events/SocksBanner";\n';
const additions = {
  'app/landing/page.tsx': [
    '        {process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED === "1" && <SocksBanner />}\n',
  ],
  'app/community/dating/cards/page.tsx': [
    '          event={process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED === "1" && showOpenCardSection && <SocksBanner />}\n',
  ],
  'app/mypage/page.tsx': [
    '      {process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED === "1" && showProfileSection && <SocksBanner member />}\n',
    `            {process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED === "1" && (
              <Link href="/admin/events/socks" prefetch={false}
                className="inline-flex h-8 items-center rounded-md border border-emerald-200 bg-white px-3 text-xs font-medium text-emerald-800">
                양말 이벤트 관리
              </Link>
            )}
`,
  ],
};

function withoutYearEndSocks(source, file) {
  if (!Object.hasOwn(additions, file)) return source;
  source = source.replace(/\r\n?/g, '\n');
  for (const fragment of [bannerImport, ...additions[file]]) {
    assert.equal(source.split(fragment).length, 2, 'Expected one exact year-end socks addition: ' + file);
    source = source.replace(fragment, '');
  }
  assert.doesNotMatch(source, /SocksBanner|YEAR_END_SOCKS_ENABLED|\/admin\/events\/socks/, 'Unexpected socks addition: ' + file);
  return source;
}

module.exports = { withoutYearEndSocks };
