# Game Night's server

A Cloudflare Worker that holds the OpenRouter key, so the app does not carry
one and nobody who plays needs one. Free on Cloudflare's free plan.

Anyone can find this server's address inside the app, so it assumes strangers
will call it:

- It only ever uses one model, a free one (`openai/gpt-oss-120b:free`),
  whatever the request asks for. Misuse can use up the day's free quota; it
  cannot spend money on the account.
- Each player's address gets 20 requests a minute. A round of any game is one
  or two.
- Answers are capped at 1,500 tokens, and oversized or malformed requests are
  refused before anything is sent on.
- The key never appears in a response or an error.

## Putting it online (about ten minutes, once)

1. Make a free account at https://dash.cloudflare.com/sign-up.
2. In a terminal:

   ```bash
   cd ~/Desktop/game-night-app/server
   npx wrangler@latest login        # opens the browser to approve
   npx wrangler@latest deploy       # prints the address, ending in .workers.dev
   npx wrangler@latest secret put OPENROUTER_API_KEY
   ```

   The last command asks for the key; paste it there. It goes straight to
   Cloudflare and is never written to a file.
3. Put the printed address, followed by `/chat`, into `GAME_NIGHT_SERVER` near
   the top of the script in `index.html`.

From then on the app talks to the server, and `config.json` is no longer used.

## Checking it

```bash
node server/test.mjs
```

Runs the server against a fake OpenRouter: the model is forced to the free
one, bad requests are refused, the rate limit holds, and the key never leaks.
