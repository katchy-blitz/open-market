# Putting Open Market on a public URL

Open Market is one small Node program that serves every site: the market at `https://your-domain/` and each seller at `https://<seller>.your-domain/`. Every seller needs its own address (its own "origin") because that is how the Cognizant runtime keeps sites apart and shows the visitor a consent card before one site asks another.

So you need three things:

1. A host that runs Node 22 or newer all the time (not a static host).
2. A domain you control, with a **wildcard** DNS record (`*.your-domain` as well as `your-domain`).
3. HTTPS that covers the wildcard.

Static-only hosts (GitHub Pages, Netlify drop, Vercel static) will not work, because sellers are created while the site runs.

## Settings

Set these on the host. Nothing else is needed.

| Setting | Example | Meaning |
| --- | --- | --- |
| `OPEN_MARKET_DOMAIN` | `openmarket.example.com` | Turns on public mode |
| `OPEN_MARKET_SCHEME` | `https` | Default is `https` |
| `PORT` | `8080` | The port your host sends traffic to (many hosts set this for you) |
| `OPEN_MARKET_DATA_DIR` | `/data` | Where seller stalls are kept. **Put a persistent disk here**, or stalls vanish on every restart |

You can use `config/deploy.json` instead of the first two (copy `config/deploy.example.json`).

Start command: `node tools/build.mjs && node tools/serve-all.mjs`

When the host already handles HTTPS for you (most do), the program listens on plain HTTP behind it. Only set `OPEN_MARKET_TLS_CERT` and `OPEN_MARKET_TLS_KEY` if the program itself must serve HTTPS.

## Easiest routes

**A small VPS with Caddy (most reliable for wildcards).** Any 5 dollar server works. Point `your-domain` and `*.your-domain` at it, run Open Market with `PORT=8080`, and put Caddy in front with a wildcard certificate (this needs a DNS plugin for your DNS provider, see Caddy's "wildcard certificates" page). Caddyfile (the `tls` line depends on your DNS provider; replace `cloudflare` and the token name with your provider's Caddy DNS module and credentials):

```
your-domain, *.your-domain {
    tls {
        dns cloudflare {env.CLOUDFLARE_API_TOKEN}
    }
    reverse_proxy 127.0.0.1:8080
}
```

**Fly.io.** Use the included `Dockerfile`, create a volume mounted at `/data`, set the settings above, and add certificates for both `your-domain` and `*.your-domain` with `fly certs add`.

**Render.** Supports wildcard custom domains and managed https, including on the free plan. Free web services have no persistent disk and sleep after 15 minutes without traffic, so on the free plan use the GitHub storage described below. A paid service can instead mount a disk at `/data`.

## Before you submit

1. Open `https://your-domain/`. The market and all eight sample stalls should load.
2. Open `https://your-domain/api/health`. Confirm `"mode":"public"`, the expected `version`, `"stall_storage":"on"` when GitHub storage is set, and `"free_assistant"`: `upstream` when a model is connected, `basic` when the built-in assistant is used.
3. Open `https://green-valley-farm.your-domain/`. The seller page should load on its own address.
4. In the market, type `2 kg salmon, 3 kg tomatoes` into the chat with no key set. You should get an answer. Then ask an open question (for example, which stalls suit a restaurant that needs fish and vegetables) and confirm `assistant_use.model` rises in `/api/health`.
5. Create a stall with Sell here, open it, then delete it from Manage.
6. Run both checks (from the folder that holds `vendor/`):
   - Files: `node vendor/agentify-website/scripts/build_network.mjs --check <site folder>`.
   - Live address: `node vendor/agentify-website/scripts/check_partner.mjs https://your-domain/open_market` (the network URL without `.network.json`). Repeat for a seller, for example `https://green-valley-farm.your-domain/green_valley_farm`.
7. Open the site in a private window to confirm it works for someone who has never visited.

## Keeping stalls on a host with no disk (Render free plan)

Render's free plan forgets its files on every restart or redeploy. Open Market can save stalls made with Sell here to a **private** GitHub repository and bring them back on start.

1. On GitHub, create a new **Private** repository, for example `open-market-data`. Leave it empty.
2. Go to GitHub > Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token. Name it `open-market-data`, choose an expiry after judging ends, set "Only select repositories" to `open-market-data`, and under Permissions > Repository permissions set **Contents** to **Read and write**. Generate it and copy the token once.
3. In Render, open the service > Environment, and add:

| Setting | Value |
| --- | --- |
| `OPEN_MARKET_STORE_REPO` | `your-github-name/open-market-data` |
| `OPEN_MARKET_STORE_TOKEN` | the token (a secret: only ever put it in Render's settings) |

4. Save. Render redeploys. Then open `/api/health`: it should show `"stall_storage":"on"`.

The repository holds stall data and a one-way hash of each owner key, which is why it must be private. Stalls are saved a few seconds after each change; a failed save is retried, and a conflicting update is refreshed and re-applied rather than overwritten. The repository is private but not encrypted, so sellers should not put passwords, keys or private documents in a stall.

## Free for judges to test

The chat needs no key. The network file sets `publisher_funded: true`, and points at this site's own free endpoint `/basic/v1`, which answers with a built-in rules-based assistant that costs nothing. Judges can also add their own key under the chat's AI model settings.

To give judges a real language model with no key, set these on the host, using a key you are happy to have rate-limited:

| Setting | Example |
| --- | --- |
| `OPEN_MARKET_LLM_UPSTREAM` | `https://api.groq.com/openai/v1` |
| `OPEN_MARKET_LLM_KEY` | your key (host secret, never in files) |
| `OPEN_MARKET_LLM_MODEL` | a tool-calling model your provider offers |
| `OPEN_MARKET_LLM_PER_HOUR` | `40` (messages per visitor per hour) |

The key stays on the server. If the allowance runs out or the model is busy, the built-in assistant answers instead, so the chat does not stop.

## The live deployment

Open Market runs on Render (Node 22, set with `NODE_VERSION=22`) at `https://openmarket.dpdns.org/`, with each seller on its own subdomain and valid https certificates. `/api/health` reports the running version, the connected assistant (`free_assistant: upstream` when a Groq model is set up) and `stall_storage: on`. Stalls created on the site are saved to a private repository and restored after a restart. The "Before you submit" checklist above is the full set of checks, including Cognizant's `check_partner.mjs`.

## Why the repository shows localhost addresses

The generated files committed to the repository (`sites/*/agent-manifest.json` and the network files) were built in local mode, so they contain `localhost` addresses. The live site does not serve those files. Every deploy runs `node tools/build.mjs` with `OPEN_MARKET_DOMAIN` and `OPEN_MARKET_SCHEME` set, which regenerates all nine networks with the public https addresses, and the server also rebuilds the market's network when it starts. To check, open `https://openmarket.dpdns.org/agent-manifest.json`: its addresses start with `https://openmarket.dpdns.org`.

## Hosting notes

The free hosting tier can be slow to wake after idle time; free web services sleep after 15 minutes without traffic, and the next visit can take about a minute. A free uptime monitor on `/api/health` greatly reduces cold starts; a paid plan removes them. Check the site shortly before judging begins.

## Node version on Render

Open Market needs **Node 22 or newer**. On Render:

1. Open your service > **Environment** and add a variable `NODE_VERSION` with the value `22` (any 22.x works). Save; Render redeploys.
2. To check it: open the service > **Logs** and look near the top of the latest deploy for a line like `Using Node.js version 22.x.x`. The first lines of a deploy also show the build command running.
3. `package.json` declares `"engines": {"node": ">=22"}`, which Render reads when `NODE_VERSION` is not set and which can resolve to a newer major version. Keep `NODE_VERSION=22` set so the version is fixed.


## Connect a free real model (Groq)

The chat answers open-ended questions when you give the server a model. Groq has a free tier.

1. Make a free account at https://console.groq.com and create an API key (it starts with `gsk_`). Keep it secret.
2. In Render, open your service > **Environment** and add:

| Name | Value |
| --- | --- |
| `OPEN_MARKET_LLM_UPSTREAM` | `https://api.groq.com/openai/v1` |
| `OPEN_MARKET_LLM_KEY` | your Groq key |
| `OPEN_MARKET_LLM_MODEL` | `openai/gpt-oss-120b` (or any tool-calling model listed in your Groq console) |
| `OPEN_MARKET_LLM_FALLBACK_MODEL` | `openai/gpt-oss-20b` (a smaller model with its own free allowance, used when the first is busy) |
| `OPEN_MARKET_LLM_PER_HOUR` | `40` (messages per visitor per hour; beyond that the built-in assistant answers) |

3. Save. Render redeploys. Open `/api/health`: `free_assistant` should say `upstream`, and `assistant_use` counts how often the model, the fallback model and the built-in assistant answered.
4. If the free limits are reached, the chat does not fail: the second model, then the built-in assistant, answers. Groq retired `llama-3.3-70b-versatile` and `llama-3.1-8b-instant` on 16 August 2026, so use current names from the Groq console. Free allowances can change.

## Marking a stall "Checked by Open Market" (optional)

Set `OPEN_MARKET_ADMIN_KEY` to a long secret in Render. Then, from any computer with PowerShell, after you have checked a seller yourself (called them, seen their shop):

```
Invoke-RestMethod -Method Post -Uri https://openmarket.dpdns.org/api/admin/verify -Headers @{ "X-Admin-Key" = "YOUR-ADMIN-KEY" } -ContentType "application/json" -Body '{"id":"the-stall-name","note":"Called and visited"}'
```

Use `"verified":false` in the body to remove the mark. Without the variable, the endpoint does not exist.

## Removing a stall whose owner key was lost (optional)

With `OPEN_MARKET_ADMIN_KEY` set (see above), the site owner can remove any stall made with Sell here. The stall's id is the first part of its address (for `blitz-farms.your-domain` it is `blitz-farms`). From PowerShell:

```
Invoke-RestMethod -Method Post -Uri https://openmarket.dpdns.org/api/admin/delete -Headers @{ "X-Admin-Key" = "YOUR-ADMIN-KEY" } -ContentType "application/json" -Body '{"id":"blitz-farms"}'
```

The sample stalls cannot be removed this way. Without the variable, the endpoint does not exist.
