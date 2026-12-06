// node server/test.mjs — runs the server against a fake OpenRouter.
import assert from 'node:assert/strict';
import worker, { MODEL, LIMITS } from './worker.js';

const KEY = 'sk-or-v1-TESTKEY-not-real-000000000000';
let sent = null;
let upstreamStatus = 200;
globalThis.fetch = async (url, init) => {
  sent = { url, init, body: JSON.parse(init.body) };
  if (upstreamStatus !== 200) return new Response(`account ${KEY} is out of credit`, { status: upstreamStatus });
  return new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n', { status: 200 });
};
const env = { OPENROUTER_API_KEY: KEY };
const call = (body, extra = {}, e = env) =>
  worker.fetch(new Request('https://x.workers.dev/chat', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'CF-Connecting-IP': '1.2.3.4' }, ...extra }), e);
const ok = { messages: [{ role: 'system', content: 'You host.' }, { role: 'user', content: 'Start.' }] };

// A good request is passed on with the key, and the stream comes back.
let res = await call(ok);
assert.equal(res.status, 200);
assert.equal(await res.text(), 'data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]\n\n');
assert.equal(sent.init.headers.Authorization, `Bearer ${KEY}`);
assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');

// The caller cannot choose a paid model, or ask for a huge answer.
await call({ ...ok, model: 'openai/gpt-4o', max_tokens: 100000 });
assert.equal(sent.body.model, MODEL);
assert.equal(sent.body.max_tokens, LIMITS.maxTokens);
assert.ok(MODEL.endsWith(':free'));

// Extra fields on a message are dropped before they reach OpenRouter.
await call({ messages: [{ role: 'user', content: 'x', name: 'y', tools: [1] }] });
assert.deepEqual(sent.body.messages, [{ role: 'user', content: 'x' }]);

// Bad requests stop here and never reach OpenRouter.
for (const [body, why] of [
  ['not json', 'not JSON'],
  [{}, 'non-empty list'],
  [{ messages: [] }, 'non-empty list'],
  [{ messages: [{ role: 'hacker', content: 'x' }] }, 'role'],
  [{ messages: [{ role: 'user', content: 5 }] }, 'role'],
  [{ messages: Array(LIMITS.messages + 1).fill({ role: 'user', content: 'x' }) }, 'too many'],
  [{ messages: [{ role: 'user', content: 'x'.repeat(LIMITS.characters + 1) }] }, 'too long'],
]) {
  sent = null;
  res = await call(body);
  assert.equal(res.status, 400, JSON.stringify(body).slice(0, 40));
  assert.match((await res.json()).error, new RegExp(why));
  assert.equal(sent, null);
}

// Wrong path or method is a 404; the browser's preflight is answered.
assert.equal((await worker.fetch(new Request('https://x.workers.dev/other', { method: 'POST', body: '{}' }), env)).status, 404);
assert.equal((await worker.fetch(new Request('https://x.workers.dev/chat'), env)).status, 404);
assert.equal((await worker.fetch(new Request('https://x.workers.dev/chat', { method: 'OPTIONS' }), env)).status, 204);

// Over the rate limit: refused before anything is sent.
sent = null;
res = await call(ok, {}, { ...env, LIMITER: { limit: async ({ key }) => ({ success: key !== '1.2.3.4' }) } });
assert.equal(res.status, 429);
assert.equal(sent, null);

// When OpenRouter refuses, the player gets a plain message and never the key.
upstreamStatus = 402;
res = await call(ok);
const text = await res.text();
assert.equal(res.status, 502);
assert.ok(!text.includes(KEY) && !text.includes('credit'), text);
upstreamStatus = 200;

// With no key configured, it says so instead of calling out.
sent = null;
assert.equal((await call(ok, {}, {})).status, 500);
assert.equal(sent, null);

console.log('all server checks passed');
