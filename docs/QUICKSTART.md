# 30-Second Developer Quickstart: Monetize & Package Any Cloudflare Worker

Turn any Cloudflare Worker, microservice, or API into a metered, 100/100 dual-surface product with **AgentPay `withMeter`** and **LaunchKit** in 30 seconds.

Zero npm build steps. Zero smart contract gas overhead. Automatic bypass for agent discovery.

---

## 1. The 3-Line Monetization Middleware

Wrap your Cloudflare Worker's `fetch` handler using `withMeter` from `./sdk/x402-meter.js`:

```javascript
import { withMeter } from './sdk/x402-meter.js';

async function handleRequest(request) {
  const url = new URL(request.url);

  if (url.pathname === '/api/premium-data') {
    return Response.json({
      success: true,
      data: "Ultra-low-latency real-time market alpha",
      settled_by: request.payment.signer
    });
  }

  return new Response("Not Found", { status: 404 });
}

// 3-Line Metering: Standard discovery routes bypass automatically!
export default {
  fetch: withMeter(handleRequest, {
    priceUsd: 0.002, // $0.002 per call
    recipient: '0x209693Bcf305A323455799981a8ca93C1844e976', // Your Base address
    clearinghouseUrl: 'https://an-sable-agentpay.moonlightlabs.workers.dev/api/verify'
  })
};
```

### What `withMeter` Handles Automatically:
1. **Free Discovery Bypass**: Requests to `/health`, `/llms.txt`, `/SKILL.md`, `/openapi.json`, and `/robots.txt` pass through with zero payment required.
2. **HTTP 402 Standard**: Returns RFC-compliant HTTP 402 with structured `WWW-Authenticate` and `x402` JSON instructions.
3. **Sub-5ms EIP-3009 Verification**: Verifies gasless transfer authorization signatures against AgentPay's high-speed clearinghouse.

---

## 2. 100/100 Dual-Surface Packaging (LaunchKit)

To ensure human developers unfurl rich social cards on Twitter/Slack and AI agents discover your capabilities cleanly, add these tags to your landing page or serve them directly:

### Drop-in `<head>` for `index.html`:
```html
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Your API — Monetized on Edge with x402</title>
  <meta name="description" content="Production-ready edge API with autonomous x402 EIP-3009 micropayments." />
  <link rel="canonical" href="https://your-api.workers.dev/" />

  <!-- OpenGraph Social Cards -->
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://your-api.workers.dev/" />
  <meta property="og:title" content="Your API — Monetized on Edge with x402" />
  <meta property="og:description" content="Production-ready edge API with autonomous x402 EIP-3009 micropayments." />
  <meta property="og:image" content="https://your-api.workers.dev/og-image.png" />

  <!-- Twitter / X Card -->
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="Your API — Monetized on Edge with x402" />
  <meta name="twitter:description" content="Production-ready edge API with autonomous x402 EIP-3009 micropayments." />
  <meta name="twitter:image" content="https://your-api.workers.dev/og-image.png" />

  <!-- Machine Discovery Links -->
  <link rel="describedby" href="/llms.txt" type="text/markdown" />
  <link rel="alternate" href="/SKILL.md" type="text/markdown" title="Agent Skill Spec" />
</head>
```

---

## 3. Automated Dual-Surface CI/CD (GitHub Action)

Add LaunchKit's zero-dependency GitHub Action to `.github/workflows/discovery.yml` to automatically verify your dual-surface score on every commit:

```yaml
name: Dual-Surface Discovery Audit
on: [push, pull_request]

jobs:
  audit:
    runs-on: ubuntu-latest
    steps:
      - name: Audit Production Endpoint
        uses: TheMoonlightLabs/launchkit@master
        with:
          url: 'https://your-api.workers.dev'
          min_score: 90
```

---

## 4. Test It Live in 5 Seconds

Test your metered endpoint using `curl`:

```bash
# 1. Probe unauthenticated -> Returns HTTP 402 with structured pricing
curl -i https://your-api.workers.dev/api/premium-data

# 2. Check machine discovery -> Bypasses paywall free of charge!
curl -sS https://your-api.workers.dev/llms.txt
curl -sS https://your-api.workers.dev/SKILL.md
```
