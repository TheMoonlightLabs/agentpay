import worker from "../dist/worker.js";
import assert from "node:assert";
import crypto from "node:crypto";

console.log("=== Testing Bundled AgentPay Worker ===");

// 1. Test GET / (HTML UI)
const reqRoot = new Request("https://agentpay.local/", { method: "GET" });
const resRoot = await worker.fetch(reqRoot);
assert.strictEqual(resRoot.status, 200);
const html = await resRoot.text();
assert(html.length > 2500, "HTML UI must be >= 2500 bytes");
assert(html.includes("AgentPay"), "Must contain AgentPay title");
console.log("✔ GET / returned 200 OK with rich UI (" + html.length + " bytes)");

// 2. Test GET /.well-known/pricing.json
const reqPricing = new Request("https://agentpay.local/.well-known/pricing.json", { method: "GET" });
const resPricing = await worker.fetch(reqPricing);
assert.strictEqual(resPricing.status, 200);
const pricingData = await resPricing.json();
assert.strictEqual(pricingData.version, "1.0.0");
console.log("✔ GET /.well-known/pricing.json returned valid spec");

// 3. Test GET /.well-known/x402.json
const reqX402 = new Request("https://agentpay.local/.well-known/x402.json", { method: "GET" });
const resX402 = await worker.fetch(reqX402);
assert.strictEqual(resX402.status, 200);
console.log("✔ GET /.well-known/x402.json returned valid discovery");

// 4. Test GET /llms.txt
const reqLlms = new Request("https://agentpay.local/llms.txt", { method: "GET" });
const resLlms = await worker.fetch(reqLlms);
assert.strictEqual(resLlms.status, 200);
console.log("✔ GET /llms.txt returned valid text");

// 5. Test Negative & Functional Checks on POST /api/premium-echo
// 5a. Without payment header: MUST return 402 Payment Required
const reqNoPay = new Request("https://agentpay.local/api/premium-echo", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ message: "test" })
});
const resNoPay = await worker.fetch(reqNoPay);
assert.strictEqual(resNoPay.status, 402, "Must return 402 without payment header");
const chal = await resNoPay.json();
assert.strictEqual(chal.error, "Payment Required");
assert.strictEqual(chal.accepted.scheme, "exact");
console.log("✔ Functional Check 1: 402 Challenge returned correctly");

// 5b. Malformed payment header: MUST return 400 Bad Request
const reqBadHeader = new Request("https://agentpay.local/api/premium-echo", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Payment-Signature": "invalid-json-string"
  },
  body: JSON.stringify({ message: "test" })
});
const resBadHeader = await worker.fetch(reqBadHeader);
assert.strictEqual(resBadHeader.status, 400);
console.log("✔ Negative Check 1: Malformed JSON header returned 400 Bad Request");

// 5c. Valid EIP-3009 roundtrip via Sandbox Helper & Signature
const privKey = crypto.randomBytes(32).toString("hex");

// Get derived address
const reqAddr = new Request("https://agentpay.local/api/sandbox/wallet-address?priv=" + privKey);
const resAddr = await worker.fetch(reqAddr);
const { address } = await resAddr.json();

// Generate signed auth
const reqSign = new Request("https://agentpay.local/api/sandbox/sign-auth", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    privateKey: privKey,
    from: address,
    to: chal.accepted.payTo,
    amount: chal.accepted.amount,
    network: chal.accepted.network
  })
});
const resSign = await worker.fetch(reqSign);
const { paymentPayload } = await resSign.json();

// Replay with valid signature
const reqWithPay = new Request("https://agentpay.local/api/premium-echo", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Payment-Signature": JSON.stringify(paymentPayload)
  },
  body: JSON.stringify({ message: "Authorized premium echo" })
});
const resWithPay = await worker.fetch(reqWithPay);
assert.strictEqual(resWithPay.status, 200, "Must return 200 OK upon valid payment");
const successBody = await resWithPay.json();
assert.strictEqual(successBody.ok, true);
assert.strictEqual(successBody.paymentDetails.payer.toLowerCase(), address.toLowerCase());
console.log("✔ Functional Check 2: Valid EIP-3009 payment accepted and echoed 200 OK!");

// 5d. Tampered signature replay: MUST return 402 with verification failed
const tamperedPayload = JSON.parse(JSON.stringify(paymentPayload));
tamperedPayload.authorization.value = "9999999"; // tampered amount
const reqTampered = new Request("https://agentpay.local/api/premium-echo", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "Payment-Signature": JSON.stringify(tamperedPayload)
  },
  body: JSON.stringify({ message: "Tampered" })
});
const resTampered = await worker.fetch(reqTampered);
assert.strictEqual(resTampered.status, 402);
console.log("✔ Negative Check 2: Tampered payment signature rejected with 402!");

// 6. Test Unit Economics Calculator API
const reqCalc = new Request("https://agentpay.local/api/unit-economics/calculate", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    pricePerCallUsd: 0.001,
    computeCostPerCallUsd: 0.0002,
    fixedMonthlyOverheadUsd: 50.0,
    targetMonthlyProfitUsd: 150.0
  })
});
const resCalc = await worker.fetch(reqCalc);
assert.strictEqual(resCalc.status, 200);
const calcRes = await resCalc.json();
assert.strictEqual(calcRes.unitEconomics.grossMarginPercent, 80.0);
assert.strictEqual(calcRes.unitEconomics.breakEvenCallsMonthly, 62500);
console.log("✔ Unit Economics Calculator returned correct margins and break-even volume!");

console.log("=== ALL WORKER INTEGRATION & NEGATIVE TESTS PASSED! ===");
