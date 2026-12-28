// Bundle AgentPay Worker into a single self-contained ES module for Cloudflare Workers
import fs from "fs";

const cryptoCode = fs.readFileSync("./src/crypto.js", "utf-8");
const workerCode = fs.readFileSync("./src/worker.js", "utf-8");

// Strip import statement from workerCode
const strippedWorker = workerCode.replace(
  /import\s*\{[\s\S]*?\}\s*from\s*["']\.\/crypto\.js["'];/,
  "// Bundled crypto routines below"
);

// Combine
const bundled = `// AgentPay v0.1.0 — Bundled Worker for Cloudflare Workers
// Standard HTTP 402 (x402) micropayment gateway, EIP-3009 verifier & unit economics engine

${cryptoCode}

${strippedWorker}
`;

fs.writeFileSync("./dist/worker.js", bundled);
console.log("✔ Bundled worker created successfully at ./dist/worker.js (" + bundled.length + " bytes)");
