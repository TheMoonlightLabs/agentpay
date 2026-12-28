import { withMeter } from '../sdk/x402-meter.js';

// Simple unit tests for x402-meter middleware
async function runTests() {
  console.log('Testing x402-meter middleware...');

  const mockHandler = async (req) => {
    return new Response(JSON.stringify({ data: 'premium-content' }), {
      headers: { 'Content-Type': 'application/json' }
    });
  };

  const metered = withMeter(mockHandler, {
    priceUsd: 0.005,
    recipient: '0x209693Bcf305A323455799981a8ca93C1844e976',
    clearinghouseUrl: 'https://mock-clearinghouse/verify'
  });

  // 1. Test bypass paths (/health)
  const healthReq = new Request('http://localhost/health');
  const healthRes = await metered(healthReq);
  if (healthRes.status !== 200) {
    throw new Error(`Expected 200 on /health, got ${healthRes.status}`);
  }
  console.log('✔ Bypass /health returned 200 OK');

  // 2. Test unauthenticated request returns 402 Payment Required
  const premiumReq = new Request('http://localhost/api/data');
  const premiumRes = await metered(premiumReq);
  if (premiumRes.status !== 402) {
    throw new Error(`Expected 402 on /api/data without header, got ${premiumRes.status}`);
  }
  const body402 = await premiumRes.json();
  if (body402.rail !== 'x402/eip-3009' || body402.pricing.price_usd !== 0.005) {
    throw new Error('402 payload missing rail or pricing attributes');
  }
  console.log('✔ Unauthenticated request returned 402 with structured x402 pricing');

  // 3. Test malformed header returns 400 Bad Request
  const badReq = new Request('http://localhost/api/data', {
    headers: { 'Authorization': 'x402 not-valid-json' }
  });
  const badRes = await metered(badReq);
  if (badRes.status !== 400) {
    throw new Error(`Expected 400 on malformed payload, got ${badRes.status}`);
  }
  console.log('✔ Malformed payment header returned fail-closed 400');

  console.log('All x402-meter middleware unit tests passed!\n');
}

runTests().catch(err => {
  console.error('Test failure:', err);
  process.exit(1);
});
