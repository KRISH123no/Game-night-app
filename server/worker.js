// Game Night's server. It holds the OpenRouter key so the app does not have
// to, and so nobody who plays needs a key of their own.
//
// Anyone can find this server's address inside the app, so it is built on the
// assumption that strangers will call it:
//
//   It only ever asks for one model, a free one, whatever the caller sends.
//   Someone who abuses it can use up the day's free quota, but cannot spend
//   money on the account.
//   Each player's address gets a limited number of requests a minute.
//   Requests are checked for size before anything is sent on.
//   The key never appears in a response, an error message or a log line.

const UPSTREAM = 'https://openrouter.ai/api/v1/chat/completions';
export const MODEL = 'openai/gpt-oss-120b:free';
export const LIMITS = { messages: 60, characters: 24000, maxTokens: 1500 };
const ROLES = new Set(['system', 'user', 'assistant']);

const CORS = {
  // The app is a desktop page, so there is no web origin to pin this to.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function reply(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

/** The messages if they are acceptable, or a reason they are not. */
export function check(body) {
  const messages = body && body.messages;
  if (!Array.isArray(messages) || messages.length === 0) return 'messages must be a non-empty list';
  if (messages.length > LIMITS.messages) return 'too many messages';
  let total = 0;
  for (const m of messages) {
    if (!m || !ROLES.has(m.role) || typeof m.content !== 'string') return 'each message needs a role and text';
    total += m.content.length;
  }
  if (total > LIMITS.characters) return 'the conversation is too long';
  return messages.map((m) => ({ role: m.role, content: m.content }));
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    if (request.method !== 'POST' || url.pathname !== '/chat') return reply(404, 'not found');
    if (!env.OPENROUTER_API_KEY) return reply(500, 'the server has no key set');

    if (env.LIMITER) {
      const who = request.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.LIMITER.limit({ key: who });
      if (!success) return reply(429, 'Too many requests. Wait a minute and try again.');
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return reply(400, 'the request is not JSON');
    }
    const messages = check(body);
    if (typeof messages === 'string') return reply(400, messages);

    const upstream = await fetch(UPSTREAM, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'X-Title': 'Game Night',
      },
      body: JSON.stringify({ model: MODEL, messages, stream: true, max_tokens: LIMITS.maxTokens }),
    });
    if (!upstream.ok || !upstream.body) {
      // OpenRouter's own message can mention the account; the player only
      // needs to know to try again.
      return reply(502, `The AI service said no (${upstream.status}). Try again in a moment.`);
    }
    return new Response(upstream.body, {
      status: 200,
      headers: { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  },
};
