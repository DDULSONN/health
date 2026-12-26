/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { test } = require('node:test'), ts = require('typescript'), { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function read(p) { return fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n'); }
function load(p) {
  const m = { exports: {} }, js = ts.transpileModule(read(p), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  new Function('require', 'module', 'exports', js)(name => name.startsWith('@/') ? load(name.slice(2) + '.ts') : require(name), m, m.exports);
  return m.exports;
}
const { sanitizeDraft } = load('lib/dating-onboarding-draft.ts');
const resume = load('lib/dating-draft-resume.ts');
const draft = fields => sanitizeDraft({ version: 1, userId: 'a', savedAt: Date.now(), step: 1, targets: { open: true, oneOnOne: true }, fields }, 'a');
test('home summary contains no written contents or completed-step claims', () => {
  const d = resume.summarizeDatingDraft(draft({ introText: 'PRIVATE_TEXT', name: 'PRIVATE_NAME' }));
  assert.deepEqual(Object.keys(d).sort(), ['savedAt','step','targets','userId'].sort());
  assert.ok(!JSON.stringify(d).includes('PRIVATE'));
  assert.equal(resume.datingDraftStepLabel(1), '내 소개');
  assert.equal(resume.datingDraftStepLabel(99), '기본 정보');
});
test('empty/default-only drafts are not advertised', () => {
  assert.equal(resume.summarizeDatingDraft(null), null);
  assert.equal(resume.summarizeDatingDraft(draft({ nickname: '닉네임' })), null);
  const d = draft({ job: '회사원' }); d.targets = { open: false, oneOnOne: false };
  assert.equal(resume.summarizeDatingDraft(d), null);
});
for (const targets of [{ open: true, oneOnOne: true }, { open: true, oneOnOne: false }, { open: false, oneOnOne: true }]) {
  for (const open of [false, true]) for (const oneOnOne of [false, true]) test('resume eligibility ' + JSON.stringify({ targets, open, oneOnOne }), () => {
    const d = { ...resume.summarizeDatingDraft(draft({ job: '회사원' })), targets };
    assert.equal(resume.canResumeDatingDraft(d, { open, oneOnOne }), (targets.open && !open) || (targets.oneOnOne && !oneOnOne));
  });
}
test('intro examples never populate inputs and never submit the form', () => {
  const source = read('components/dating/GuidedIntroductionField.tsx');
  assert.equal((source.match(/onChange\(/g) || []).length, 1);
  assert.match(source, /onChange\(event\.target\.value\)/);
  assert.match(source, /type="button"/);
  assert.ok(!/fetch\(|localStorage|innerHTML|onChange\(example/.test(source));
});
test('home draft refresh never adds server traffic or timers', () => {
  const source = read('lib/use-dating-draft-resume.ts');
  assert.ok(!/fetch\(|getUser\(|setInterval\(|setTimeout\(/.test(source));
  assert.match(source, /session\?\.user\.id === userId/);
  assert.match(source, /draft\?\.userId === userId/);
});
test('draft/schema/upload unchanged; registration only adds the separately tested post-response reward', () => {
  const base = file => execFileSync('git', ['show', '185a0e8:' + file], { cwd: root, encoding: 'utf8' }).replace(/\r\n/g, '\n');
  for (const file of ['lib/dating-onboarding-validation.ts','lib/dating-onboarding-draft.ts','lib/use-dating-onboarding-draft.ts',
    'app/api/dating/cards/my/route.ts','app/api/dating/1on1/cards/route.ts','app/api/mypage/phone-verification/send/route.ts',
    'app/api/mypage/phone-verification/verify/route.ts']) {
    const source = file === 'app/api/dating/1on1/cards/route.ts' ? read(file)
      .replace('import { after, NextResponse } from "next/server";\nimport { grantReturnProfileRewardSafely } from "@/lib/return-profile-reward-server";', 'import { NextResponse } from "next/server";')
      .replace(/  \/\/ Optional benefit: never turn a successful registration into a failure\.\n  try \{\n    after\(\(\) => grantReturnProfileRewardSafely\(admin, user.id\)\);\n  \} catch \{\n    console.warn\("\[return-profile-reward\] deferred to next authenticated visit"\);\n  \}\n/, '') : read(file);
    // Retrieval now supports same-audience automatic resume. All local writes,
    // flush guards, cleanup and logout behavior stay pinned to the original hook.
    if (file === 'lib/use-dating-onboarding-draft.ts') {
      const persistence = text => text.slice(text.indexOf('  const flush ='));
      assert.match(source, /saved && !restoreCurrent\(saved\) \? saved : null/);
      assert.equal(persistence(source), persistence(base(file)), file);
    } else assert.equal(source, base(file), file);
  }
  // Pin to deployed handlers including the validated friend-link return; UI polish must not change them.
  const file = 'app/onboarding/dating/page.tsx', before = execFileSync('git', ['show', '550ef281:' + file], { cwd: root, encoding: 'utf8' }).replace(/\r\n/g, '\n'), after = read(file);
  // Step navigation is covered separately by check-onboarding-polish and the 4/5-step browser journeys.
  const handlers = s => [s.slice(s.indexOf('  const validateStep ='), s.indexOf('  const fieldErrors =')),
    s.slice(s.indexOf('  const uploadOpenCardPhotos ='), s.indexOf('  if (checking)'))].join('\n');
  assert.equal(handlers(after), handlers(before));
  const changed = execFileSync('git', ['diff', '--name-only'], { cwd: root, encoding: 'utf8' });
  // Payment confirmation has an exact-baseline check in check-all-pass-profile-offer.cjs.
  // Paid-card safety changes are exercised against the real handlers by check-site-audit-fixes.cjs.
  const isolatedAdditions = new Set(['app/api/dating/1on1/cards/route.ts', 'app/api/payments/toss/create/route.ts',
    'app/api/payments/toss/confirm/route.ts', 'app/api/dating/all-pass-offer/route.ts', 'supabase/sql/all_pass_profile_offer.sql',
    'app/api/dating/paid/create/route.ts', 'app/api/dating/paid/list/route.ts',
    'app/api/dating/paid/[id]/route.ts', 'app/api/dating/paid/apply/route.ts']);
  assert.ok(!changed.split(/\s+/).some(file => !isolatedAdditions.has(file) && /^(app\/api\/(dating|payments|mypage\/phone-verification)\/|supabase\/)/.test(file)));
});
