import worker from "../dist/worker.js";
import assert from "node:assert";

console.log("=== AgentPay Zero-500 Negative & Edge Boundary Audit ===");

async function testRoute(name, request, expectedStatus, validator) {
  process.stdout.write(`• Checking ${name}... `);
  let res;
  try {
    res = await worker.fetch(request);
  } catch (err) {
    console.error(`FAILED: Threw unhandled exception: ${err.message}`);
    process.exit(1);
  }

  assert.notStrictEqual(res.status, 500, `Gate-0 Failure: ${name} returned unhandled 500 Internal Server Error`);

  if (Array.isArray(expectedStatus)) {
    assert(expectedStatus.includes(res.status), `Expected ${expectedStatus.join(" or ")}, got ${res.status}`);
  } else if (expectedStatus) {
    assert.strictEqual(res.status, expectedStatus, `Expected status ${expectedStatus}, got ${res.status}`);
  }

  if (validator) {
    await validator(res);
  }
  console.log(`✔ (Status ${res.status})`);
}

// 1. Unknown route returns clean 404
await testRoute(
  "GET /unknown-random-route -> 404",
  new Request("https://agentpay.local/api/nonexistent-route-v99", { method: "GET" }),
  404,
  async (res) => {
    const text = await res.text();
    assert(text.includes("Not Found"), "Response should explain route not found");
  }
);

// 2. Unsupported HTTP methods return clean 404/405 without 500
await testRoute(
  "PUT /api/premium-echo -> 404",
  new Request("https://agentpay.local/api/premium-echo", { method: "PUT" }),
  404
);

await testRoute(
  "DELETE /api/unit-economics/calculate -> 404",
  new Request("https://agentpay.local/api/unit-economics/calculate", { method: "DELETE" }),
  404
);

// 3. Sandbox sign-auth missing fields -> fail-closed 400
await testRoute(
  "POST /api/sandbox/sign-auth with empty JSON -> 400",
  new Request("https://agentpay.local/api/sandbox/sign-auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({})
  }),
  400,
  async (res) => {
    const data = await res.json();
    assert(data.error.includes("Missing required parameters"), "Should report missing required parameters");
  }
);

// 4. Sandbox sign-auth malformed JSON body -> fail-closed 400
await testRoute(
  "POST /api/sandbox/sign-auth with invalid JSON syntax -> 400",
  new Request("https://agentpay.local/api/sandbox/sign-auth", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "MALFORMED_JSON_{"
  }),
  400,
  async (res) => {
    const data = await res.json();
    assert(data.error && data.error.length > 0, "Should report parsing error");
  }
);

// 5. Sandbox wallet-address with invalid private key hex -> fail-closed 400
await testRoute(
  "GET /api/sandbox/wallet-address with invalid private key -> 400",
  new Request("https://agentpay.local/api/sandbox/wallet-address?priv=not-a-valid-hex", { method: "GET" }),
  400,
  async (res) => {
    const data = await res.json();
    assert(data.error && data.error.length > 0, "Should report error");
  }
);

// 6. Unit economics calculate with non-numeric inputs -> handles cleanly without 500
await testRoute(
  "POST /api/unit-economics/calculate with non-numeric strings -> 200/400 (no 500)",
  new Request("https://agentpay.local/api/unit-economics/calculate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pricePerCallUsd: "NaN", computeCostPerCallUsd: "infinity" })
  }),
  [200, 400]
);

// 7. Unit economics calculate with empty / malformed JSON -> 400
await testRoute(
  "POST /api/unit-economics/calculate with malformed JSON -> 400",
  new Request("https://agentpay.local/api/unit-economics/calculate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "BROKEN_JSON_PAYLOAD"
  }),
  400
);

// 8. CORS preflight OPTIONS request returns 200/204 with required headers
await testRoute(
  "OPTIONS /api/premium-echo -> 204/200 CORS headers",
  new Request("https://agentpay.local/api/premium-echo", { method: "OPTIONS" }),
  [200, 204],
  async (res) => {
    assert(res.headers.has("Access-Control-Allow-Origin"), "Must include Access-Control-Allow-Origin header");
  }
);

// 9. Premium echo with oversized / corrupted Payment-Signature header -> 400
await testRoute(
  "POST /api/premium-echo with truncated Payment-Signature -> 400",
  new Request("https://agentpay.local/api/premium-echo", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Payment-Signature": '{"authorization":{"from":"0x123"' // Truncated JSON
    },
    body: JSON.stringify({ test: true })
  }),
  400,
  async (res) => {
    const data = await res.json();
    assert(data.error.includes("Invalid Payment-Signature"), "Must report invalid signature header");
  }
);

console.log("=== ALL ZERO-500 EDGE BOUNDARY TESTS PASSED SUCCESSFULLY! ===");
