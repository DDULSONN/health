/* eslint-disable @typescript-eslint/no-require-imports */
// Actual ChatPage with synthetic reads and a no-op read receipt, loopback only.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const webpack = require('webpack');
const root = path.resolve(__dirname, '..');
const roomId = 'fixture-room';
const sourceId = 'fixture-source';
const stamp = '2026-12-13T01:00:00.000Z';
const privateRow = { match_id: '00000000-0000-4000-8000-000000000052', peer_name: '별하나', last_message: '1:1 테스트 메시지',
  last_message_at: stamp, updated_at: stamp, unread_count: 1 };
const inboxRow = { thread_id: roomId, source_kind: 'open', source_id: sourceId, peer_user_id: 'fixture-peer', peer_nickname: '가상상대',
  status: 'open', unread_count: 2, last_message: '대화 목록 미리보기', last_message_at: stamp, created_at: stamp };
const thread = { id: roomId, source_kind: 'open', source_id: sourceId, current_user_id: 'fixture-member', user_a_id: 'fixture-member',
  user_b_id: 'fixture-peer', user_a_nickname: '검증회원', user_b_nickname: '가상상대', status: 'open', created_at: stamp };
const message = { id: 'fixture-message', thread_id: roomId, sender_id: 'fixture-peer', receiver_id: 'fixture-member',
  content: '열어야 보이는 가상 메시지', created_at: stamp, is_read: false };

async function startPreview(port = 0) {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'gymtools-chat-mobile-'));
  const adapter = path.join(__dirname, 'fixtures/chat-mobile-adapters.tsx');
  await new Promise((resolve, reject) => {
    const compiler = webpack({ mode: 'development', devtool: false, entry: path.join(__dirname, 'fixtures/chat-mobile-browser.tsx'),
      output: { path: output, filename: 'fixture.js' },
      resolve: { extensions: ['.tsx','.ts','.js'], alias: {
        'next/link': adapter, '@/lib/supabase/client': adapter, '@': root,
      } },
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.join(__dirname, 'fixtures/profile-ux-loader.cjs') }] },
    });
    compiler.run((error, stats) => {
      compiler.close(() => {});
      if (error || stats.hasErrors()) reject(error ?? Error(stats.toString({ all: false, errors: true })));
      else resolve();
    });
  });
  const styles = path.join(root, 'app/globals.css');
  const css = (await require('postcss')([require('@tailwindcss/postcss')({ base: root })])
    .process(fs.readFileSync(styles, 'utf8'), { from: styles })).css;
  const log = { reads: [], requests: [], blocked: [] };
  const server = http.createServer(async (req, res) => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403); return res.end(); }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; form-action 'none'; base-uri 'none'");
    const url = new URL(req.url, origin);
    function json(status, body) {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    }
    if (req.method === 'POST' && url.pathname === '/api/dating/chat/read') {
      let text = '';
      for await (const chunk of req) {
        text += chunk;
        if (text.length > 2048) return json(413, { ok: false });
      }
      let body;
      try { body = JSON.parse(text); } catch { return json(400, { ok: false }); }
      if (body.thread_id !== roomId) return json(400, { ok: false });
      log.reads.push(body.thread_id);
      return json(200, { ok: true });
    }
    if (req.method !== 'GET') { log.blocked.push(url.pathname); return json(405, { ok: false }); }
    if (url.pathname === '/fixture.js') { res.setHeader('Content-Type', 'text/javascript; charset=utf-8'); return res.end(fs.readFileSync(path.join(output, 'fixture.js'))); }
    if (url.pathname === '/fixture.css') { res.setHeader('Content-Type', 'text/css; charset=utf-8'); return res.end(css); }
    if (url.pathname.startsWith('/api/')) {
      log.requests.push(url.pathname);
      const variant = url.searchParams.get('fixture') || 'filled';
      switch (url.pathname) {
        case '/api/dating/chat/inbox': return json(200, { items: variant === 'filled' ? [inboxRow] : [] });
        case '/api/dating/chat/available': return json(200, { items: variant === 'filled' ? [{
          sourceKind: 'open', sourceId: 'fixture-new', peerUserId: 'fixture-new-person', peerNickname: '새 연결 상대',
          title: '오픈카드로 연결', createdAt: stamp, thread_id: null,
        }] : [] });
        case '/api/dating/chat/thread': return url.searchParams.get('thread_id') === roomId
          ? json(200, { thread, messages: [message], pagination: { has_more: false, older_cursor: null } })
          : json(404, { message: '대화가 없어요.' });
        case '/api/dating/chat/profile': return json(404, { error: '미리보기용 대화예요.' });
        case '/api/dating/1on1/private-chat/inbox':
          if (variant.startsWith('private')) await new Promise(done => setTimeout(done, 180));
          return variant === 'private-error' ? json(503, { error: '가상 조회 오류' })
            : json(200, { items: variant === 'filled' || variant === 'private' ? [privateRow] : [] });
        default: return json(404, { error: '이 조회는 로컬 미리보기 범위가 아니에요.' });
      }
    }
    if (url.pathname !== '/chat') { res.writeHead(404); return res.end(); }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end('<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>짐툴 · 채팅 미리보기</title><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  return { server, output, log, origin: `http://127.0.0.1:${server.address().port}` };
}

module.exports = { startPreview, roomId, sourceId };
if (require.main === module) startPreview(Number(process.env.CHAT_MOBILE_PREVIEW_PORT || 3220))
  .then(({ origin }) => console.log(`Preview: ${origin}/chat`))
  .catch(error => { console.error(error); process.exitCode = 1; });
