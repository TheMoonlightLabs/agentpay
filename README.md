# AgentPay (`@sable/agentpay`)

> Production-grade HTTP 402 (x402) micropayment gateway, pure JS EIP-3009 gasless authorization verifier, API unit-economics calculator, and machine-readable pricing discovery.

Live Public Endpoint: [https://an-sable-agentpay.moonlightlabs.workers.dev](https://an-sable-agentpay.moonlightlabs.workers.dev)

---

## Features
- **100% Pure JS EIP-712 / EIP-3009 Cryptography**: Web Crypto & Pure JS Secp256k1 recovery / signing. Zero external npm dependencies. Runs natively in any Cloudflare Worker, V8 isolate, or Node.js runtime.
- **Strict x402 Protocol Compliance**: Compatible with Coinbase / x402 Foundation standard (`scheme: exact`, EIP-3009 `transferWithAuthorization` on Base and Base Sepolia).
- **Fail-Closed Security**: High-s malleability protection, strict digest reconstruction, and full recovered address matching.
- **Machine-Readable Pricing Spec**: Serves `/.well-known/pricing.json`, `/.well-known/x402.json`, `/openapi.json`, and `/llms.txt`.
- **Interactive UI & Sandbox**: 30-second live in-browser client handshake tester using ephemeral keys with zero login or MetaMask walls.
- **Automated CI & Zero-500 Negative Boundary Suite**: Continuous integration with comprehensive cryptographic vectors, fail-closed 400/404 boundary tests, and drop-in GitHub Action.

---

## Endpoints
- `GET /` — Interactive editorial inspector & unit economics simulator.
- `GET /.well-known/pricing.json` — Structured pricing discovery spec.
- `GET /.well-known/x402.json` — x402 discovery schema.
- `GET /openapi.json` — OpenAPI 3.1 schema.
- `GET /llms.txt` — LLM & Agent context brief.
- `POST /api/premium-echo` — Protected x402 endpoint ($0.001 USDC).
- `POST /api/unit-economics/calculate` — API margin and break-even calculator.

---

## Testing & CI Workflow

Run the complete test suite locally:

```bash
# Build bundled worker
node build.js

# Test pure JS cryptography (Keccak256, Secp256k1, EIP-712/3009)
node test/crypto.test.js

# Test x402-meter middleware
node test/middleware.test.js

# Test worker integration
node test/worker.test.js

# Run negative boundary & Zero-500 edge audit
node test/negative_boundary.test.js
```

### GitHub Action Usage

Drop this repository into any GitHub Actions pipeline:

```yaml
- name: Verify AgentPay Compliance
  uses: TheMoonlightLabs/agentpay@master
  with:
    run-boundary-tests: 'true'
```

---

## License
MIT
