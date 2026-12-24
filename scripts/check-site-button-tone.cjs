/* eslint-disable @typescript-eslint/no-require-imports */
// Pin the reviewed presentation contract with JSX className attributes removed.
// Intentional UX changes must be regression-tested and explicitly re-baselined.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const ts = require('typescript'), assert = require('node:assert/strict');
const { withoutYearEndSocks } = require('./fixtures/year-end-socks-contract.cjs');
const root = path.resolve(__dirname, '..');
function contract(source) {
  source = require('./fixtures/private-contact-contract.cjs').withoutPrivateView(source);
  // Git uses LF on Linux and may check out CRLF on Windows. JSX text retains
  // source line endings even when the printer's newLine option is specified.
  source = source.replace(/\r\n?/g, '\n');
  const ast = ts.createSourceFile('view.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const result = ts.transform(ast, [context => function visit(node) {
    if (ts.isJsxAttribute(node) && node.name.getText(ast) === 'className') return undefined;
    return ts.visitEachChild(node, visit, context);
  }]);
  const canonical = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed }).printFile(result.transformed[0]);
  result.dispose();
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
function withoutInstagramSpotlightAdmin(source) {
  // Shared My Page entry point for the existing voucher and Love Pass checks.
  source = withoutYearEndSocks(source, 'app/mypage/page.tsx');
  // Only these feature-gated additions are reviewed separately by the actual
  // admin spotlight browser test. Keep the old voucher and match contract.
  if (source.includes('const AdminInstagramSpotlightPanel = dynamic(')) {
    const additions = [
      'const AdminInstagramSpotlightPanel = dynamic(() => import("@/components/admin/AdminInstagramSpotlightPanel"));\n',
      'const INSTAGRAM_SPOTLIGHT_ENABLED = process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED === "1";\n',
      '  | "instagram_spotlight"\n',
      `            {INSTAGRAM_SPOTLIGHT_ENABLED ? (
              <button
                type="button"
                aria-pressed={adminManageTab === "instagram_spotlight"}
                onClick={() => setAdminManageTab("instagram_spotlight")}
                className={` + '\`h-8 rounded-md border px-3 text-xs font-medium ${\n' + `                  adminManageTab === "instagram_spotlight" ? "border-violet-600 bg-violet-600 text-white" : "border-violet-200 bg-white text-violet-800"
                }\`}
              >
                인스타 소개 신청
              </button>
            ) : null}
`,
      '          {INSTAGRAM_SPOTLIGHT_ENABLED && adminManageTab === "instagram_spotlight" ? <AdminInstagramSpotlightPanel /> : null}\n\n',
    ];
    for (const fragment of additions) {
      assert.equal(source.split(fragment).length, 2, 'exactly one reviewed Instagram spotlight admin addition');
      source = source.replace(fragment, '');
    }
  }
  return source;
}
// Normalize reviewed additive metadata and the separate Love Pass SKU result
// branch; keep the prior matching/payment action contract pinned.
function withoutNewCandidateNoticeType(source) {
  source = require('./fixtures/contact-checkout-contract.cjs').withoutCheckoutObservations(source);
  source = require('./fixtures/love-pass-payment-contract.cjs').withoutLovePassMypageAdditions(source);
  source = require('./fixtures/profile-state-contract.cjs').withoutProfileStateNotice(source, 'app/mypage/page.tsx');
  source = withoutInstagramSpotlightAdmin(source);
  const line = '  new_candidate_notice?: import("@/lib/dating-1on1-new-candidate-notice").OneOnOneNewCandidateNotice | null;\n';
  assert.equal(source.split(line).length, 2, 'exactly one reviewed optional metadata type');
  return source.replace(line, '');
}
module.exports = { contract, withoutInstagramSpotlightAdmin, withoutNewCandidateNoticeType };
if (require.main === module) {
  const { test } = require('node:test');
  const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/site-button-tone-contract.json'), 'utf8'));
  test('landing has exactly one reviewed gated socks banner and import', () => {
    const file = 'app/landing/page.tsx';
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    withoutYearEndSocks(source, file);
    assert.throws(() => withoutYearEndSocks(source.replace('=== "1" && <SocksBanner', '=== "0" && <SocksBanner'), file));
    assert.throws(() => withoutYearEndSocks(source + source, file));
  });
  for (const [file, hash] of Object.entries(baseline.files)) {
    test('reviewed presentation contract: ' + file, () => {
      const raw = require('./fixtures/love-pass-view-contract.cjs').withoutLovePassCardView(fs.readFileSync(path.join(root, file), 'utf8'), file);
      const source = file === 'app/mypage/page.tsx' ? withoutNewCandidateNoticeType(raw)
        : file === 'app/community/dating/cards/page.tsx' ? require('./fixtures/love-pass-payment-contract.cjs').withoutSingleCandidateHomeChanges(
          require('./fixtures/matching-participation-contract.cjs').withoutParticipationMetadata(
            require('./fixtures/contact-checkout-contract.cjs').withoutCheckoutObservations(withoutYearEndSocks(raw, file)))) : raw;
      assert.equal(contract(source), hash, 'Non-style changes require behavior tests and a reviewed baseline');
      assert.equal(contract(source.replace(/\r?\n/g, '\r\n')), hash, 'Windows checkout must match');
      assert.equal(contract(source.replace(/\r\n/g, '\n')), hash, 'Linux checkout must match');
      assert.ok(!source.includes('\uFFFD'), 'No broken Unicode');
    });
  }
  test('contract ignores styles, but detects text, action and condition changes', () => {
    const original = 'export const View = () => <button className="old" disabled={busy} onClick={submit}>수락</button>;';
    const hash = contract(original);
    assert.equal(contract(original.replace('className="old"', 'className="new"')), hash);
    for (const [before, after] of [['수락', '거절'], ['submit', 'cancel'], ['{busy}', '{false}']]) {
      assert.notEqual(contract(original.replace(before, after)), hash);
    }
  });
}
