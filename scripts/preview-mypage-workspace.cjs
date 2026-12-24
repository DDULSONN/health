/* eslint-disable @typescript-eslint/no-require-imports */
// Builds the real MyPage and mobile navigation against a loopback-only read
// fixture. No .env files, credentials, external fetches or mutations.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const webpack = require('webpack');
const root = path.resolve(__dirname, '..');
const variants = new Set(['populated', 'empty', 'error', 'unverified']);
const image = '/fixture-profile.svg';
const uuid = i => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

function createReadFixture() {
  const now = Date.now();
  const offset = hours => new Date(now + hours * 3600000).toISOString();
  const stamp = offset(-9);
  const person = { id: uuid(11), user_id: 'fixture-member', name: '운동산책', sex: 'female', age: 29,
    birth_year: 1997, height_cm: 166, region: '서울', job: '회사원', intro_text: '퇴근 후 운동하고 주말엔 산책해요.',
    strengths_text: '얘기를 잘 들어줘요.', preferred_partner_text: '같이 운동을 즐기는 분', smoking: 'non_smoker',
    workout_frequency: '3_4', status: 'approved', created_at: offset(-72), photo_signed_urls: [image] };
  const peer = { ...person, id: uuid(12), user_id: 'fixture-peer', name: '저녁러너', sex: 'male',
    height_cm: 177, intro_text: '가볍게 러닝하는 걸 좋아해요.' };
  const card = { id: uuid(21), user_id: person.user_id, sex: 'female', display_nickname: '운동산책', age: 29,
    region: '서울', photo_visibility: 'blur', status: 'public', applicant_count: 1, auto_requeue_count: 0,
    created_at: offset(-48), published_at: stamp, expires_at: offset(20) };
  const application = { id: uuid(31), card_id: card.id, applicant_user_id: 'fixture-peer',
    applicant_display_nickname: '저녁러너', age: 30, height_cm: 177, region: '서울', job: '회사원',
    training_years: 2, status: 'submitted', intro_text: '주말에 같이 산책해요.', created_at: stamp,
    instagram_id: null, photo_signed_urls: [image] };
  const match = { id: uuid(41), role: 'candidate', state: 'source_selected', action_required: true,
    contact_exchange_status: 'none', source_card_id: peer.id, candidate_card_id: person.id,
    source_card: peer, candidate_card: person, counterparty_card: peer, counterparty_phone: null,
    created_at: stamp, updated_at: stamp };
  const eligibleMatch = { ...match, id: uuid(42), role: 'source', state: 'mutual_accepted', action_required: false,
    contact_exchange_status: 'awaiting_applicant_payment', source_card_id: person.id, candidate_card_id: peer.id,
    source_card: person, candidate_card: peer };
  const order = { id: uuid(51), toss_order_id: 'fixture-order-20261213', product_type: 'apply_credits',
    order_name: '오픈카드 지원권', product_meta: { credits: 5 }, amount: 4900, status: 'paid', approved_at: stamp,
    created_at: stamp, method: '가상 결제', receiptUrl: null };

  return (url, variant) => {
    const filled = variant === 'populated' || variant === 'error';
    if (variant === 'error' && url.pathname === '/api/dating/cards/my/received')
      return [503, { error: '검증용 조회 오류예요. 다시 시도해 주세요.' }];
    let body;
    switch (url.pathname) {
      case '/api/mypage/summary':
        body = { profile: { email: 'preview@example.invalid', nickname: '운동산책', nickname_changed_count: 0,
          nickname_change_credits: 0, phone_verified: variant !== 'unverified',
          phone_verified_at: variant === 'unverified' ? null : offset(-80), swipe_profile_visible: true },
          account: { is_banned: false }, isAdmin: false, weekly_win_count: 0, bodycheck_posts: [] };
        break;
      case '/api/dating/cards/my/received': body = { cards: filled ? [card] : [], applications: filled ? [application] : [] }; break;
      case '/api/dating/1on1/my': body = { items: filled ? [person] : [], plus: null }; break;
      case '/api/dating/1on1/matches/my': body = { items: filled ? [match, eligibleMatch] : [] }; break;
      case '/api/dating/1on1/recommendations/my': body = { items: [] }; break;
      case '/api/dating/1on1/contact-care':
        body = url.searchParams.get('summary') === '1' ? { remaining: filled ? 1 : 0 }
          : { active: true, starts_at: offset(-120), payments: [], matches: filled ? [{ id: eligibleMatch.id, name: peer.name }] : [],
            claim: null, manual_remaining: filled ? 1 : 0, next_matches_cursor: null };
        break;
      case '/api/mypage/payments':
        body = { ok: true, summary: { creditsRemaining: filled ? 5 : 0, baseLimit: 5, baseRemaining: 3,
          moreViewMale: 'none', moreViewFemale: 'none' }, orders: filled ? [order, ...['paid','ready','canceled'].map((status,i) => ({
            ...order, id: uuid(52+i), toss_order_id: 'fixture-pass-'+status, product_type: 'dating_love_pass_30d',
            order_name: '짐툴 연애 패스', product_meta: {}, status, amount: 30000,
          }))] : [] };
        break;
      case '/api/dating/paid/my/status': body = { card: null, checked_at: offset(0) }; break;
      case '/api/dating/chat/badge': body = { unreadCount: 0, availableCount: 0 }; break;
      case '/api/dating/friend-shares': body = { ok: true, enabled: true, links: [] }; break;
      case '/api/dating/cards/my/swipe-status':
        body = { can_dismiss_incoming: true, outgoing_likes: [], incoming_likes: [],
          summary: { incoming_pending: 0, outgoing_pending: 0, mutual_matches: 0 } };
        break;
      case '/api/dating/cards/swipe/subscription':
        body = { status: 'none', dailyLimit: 5, baseLimit: 5, premiumLimit: 30, priceKrw: 30000, durationDays: 30 };
        break;
      case '/api/dating/cards/write-enabled': body = { enabled: true }; break;
      case '/api/dating/apply-credits/status': body = { ok: true, loggedIn: true, baseRemaining: 3, creditsRemaining: filled ? 5 : 0 }; break;
      case '/api/mypage/marketing-consent': body = { opted_out: false }; break;
      case '/api/dating/cards/my/applied':
      case '/api/dating/cards/my/connections':
      case '/api/dating/paid/my/applied':
      case '/api/dating/paid/my/connections':
      case '/api/dating/paid/my/received':
      case '/api/dating/1on1/phone-blocks':
      case '/api/dating/contact-blocks':
      case '/api/dating/blocks':
      case '/api/dating/reels/my-access':
      case '/api/mypage/support':
      case '/api/mypage/love-fortune':
      case '/api/cert-requests':
        body = { ok: true, items: [], cards: [], applications: [], inquiries: [], readings: [] };
        break;
      default: return [404, { error: '로컬 미리보기에서 제공하지 않는 조회예요.' }];
    }
    return [200, body];
  };
}

async function startPreview(port = 0) {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-mypage-workspace-'));
  const adapter = path.join(__dirname, 'fixtures/recommendation-refresh-adapters.tsx');
  await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', devtool: false,
      entry: path.join(__dirname, 'fixtures/mypage-workspace-browser.tsx'),
      output: { path: output, filename: 'fixture.js' },
      resolve: { extensions: ['.tsx', '.ts', '.js'], fallback: { crypto: false }, alias: {
        'next/link': adapter, 'next/image': adapter, 'next/navigation': adapter, '@/lib/supabase/client': adapter, '@': root,
      } },
      plugins: [new webpack.DefinePlugin({
        'process.env.NEXT_PUBLIC_OPENKAKAO_URL': 'undefined',
        'process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED': '"0"', 'process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED': '"0"',
      })],
      module: { rules: [
        { test: /\.tsx?$/, exclude: /node_modules/, use: path.join(__dirname, 'fixtures/mypage-workspace-loader.cjs') },
        { test: /\.module\.css$/, use: path.join(__dirname, 'fixtures/landing-stories-css-loader.cjs') },
      ] },
    });
    compiler.run((error, stats) => {
      compiler.close(() => {});
      if (error || stats.hasErrors()) reject(error ?? Error(stats.toString({ all: false, errors: true })));
      else resolve();
    });
  });
  const stylesPath = path.join(root, 'app/globals.css');
  const css = (await require('postcss')([require('@tailwindcss/postcss')({ base: root })])
    .process(fs.readFileSync(stylesPath, 'utf8'), { from: stylesPath })).css +
    '\n:root{--font-geist-sans:Arial;--font-geist-mono:monospace}';
  const readFixture = createReadFixture();
  const log = { reads: [], writeAttempts: [] };
  const server = http.createServer((req, res) => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403); return res.end(); }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; form-action 'none'; base-uri 'none'");
    const url = new URL(req.url, origin);
    if (req.method !== 'GET') { log.writeAttempts.push(url.pathname); res.writeHead(405); return res.end('로컬 미리보기에서는 조회만 가능해요.'); }
    if (url.pathname === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); return res.end(fs.readFileSync(path.join(output, 'fixture.js'))); }
    if (url.pathname === '/fixture.css') { res.setHeader('Content-Type', 'text/css; charset=utf-8'); return res.end(css); }
    if (url.pathname === image) {
      res.setHeader('Content-Type', 'image/svg+xml');
      return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="300" viewBox="0 0 240 300"><rect width="240" height="300" fill="#f5ebe7"/><circle cx="120" cy="100" r="36" fill="#dbc1ba"/><path d="M58 218v-21a62 62 0 0 1 124 0v21" fill="#dbc1ba"/></svg>');
    }
    if (url.pathname.startsWith('/api/')) {
      const requested = url.searchParams.get('fixture');
      const variant = variants.has(requested) ? requested : 'populated';
      log.reads.push(url.pathname);
      const [status, body] = readFixture(url, variant);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(body));
    }
    if (url.pathname !== '/mypage' && url.pathname !== '/') { res.writeHead(404); return res.end('이 주소는 로컬 미리보기 범위가 아니에요.'); }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end('<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>짐툴 · 마이페이지 미리보기</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return { server, output, log, origin: `http://127.0.0.1:${server.address().port}` };
}

module.exports = { startPreview };
if (require.main === module) startPreview(Number(process.env.MYPAGE_WORKSPACE_PREVIEW_PORT || 3217))
  .then(({ origin }) => console.log(`Preview: ${origin}/mypage`))
  .catch(error => { console.error(error); process.exitCode = 1; });
