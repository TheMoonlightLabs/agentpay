import {
  keccak256,
  bytesToHex,
  hexToBytes,
  computeDomainSeparator,
  computeEIP3009StructHash,
  computeEIP712Digest,
  signEIP712Digest,
  privateKeyToAddress,
  verifyEIP3009Signature,
  SUPPORTED_NETWORKS
} from "../src/crypto.js";
import assert from "node:assert";
import crypto from "node:crypto";

console.log("=== Testing Pure JS Keccak256 ===");
const emptyHash = bytesToHex(keccak256(""));
assert.strictEqual(emptyHash, "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
console.log("✔ Keccak256 vectors passed!");

console.log("=== Testing EIP-712 / EIP-3009 Roundtrip Signing & Verification ===");

// 1. Generate random test private key
const privKeyBytes = crypto.randomBytes(32);
const privKeyHex = privKeyBytes.toString("hex");
const evmAddress = await privateKeyToAddress(privKeyHex);
console.log("Derived EVM Address:", evmAddress);

// 2. Setup EIP-3009 Authorization
const net = SUPPORTED_NETWORKS["eip155:84532"];
const domain = {
  name: net.domainName,
  version: net.domainVersion,
  chainId: net.chainId,
  verifyingContract: net.usdcAddress
};

const auth = {
  from: evmAddress,
  to: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
  value: "1000", // $0.001 USDC (6 decimals)
  validAfter: "0",
  validBefore: String(Math.floor(Date.now() / 1000) + 3600),
  nonce: "0x" + crypto.randomBytes(32).toString("hex")
};

const domainSep = computeDomainSeparator(domain);
const structHash = computeEIP3009StructHash(auth);
const digest = computeEIP712Digest(domainSep, structHash);

// 3. Sign using our pure JS secp256k1 signer
const sigHex = signEIP712Digest(digest, privKeyHex);
console.log("Generated 65-byte Signature:", sigHex);

// 4. Verify using our pure JS verifier
const verificationResult = await verifyEIP3009Signature({
  network: "eip155:84532",
  authorization: auth,
  signature: sigHex
});

console.log("Verification Result:", verificationResult);
assert.strictEqual(verificationResult.valid, true);
assert.strictEqual(verificationResult.recoveredAddress.toLowerCase(), evmAddress.toLowerCase());
console.log("✔ Round-trip pure JS EIP-3009 signing & verification succeeded!");

// 5. Test negative cases (tampered value, invalid signature)
console.log("=== Testing Negative Security Checks ===");
const tamperedAuth = { ...auth, value: "2000" }; // tampered value!
const failResult = await verifyEIP3009Signature({
  network: "eip155:84532",
  authorization: tamperedAuth,
  signature: sigHex
});
console.log("Tampered Value Check Result:", failResult.valid, failResult.error);
assert.strictEqual(failResult.valid, false);

const malformedSigResult = await verifyEIP3009Signature({
  network: "eip155:84532",
  authorization: auth,
  signature: "0x1234"
});
assert.strictEqual(malformedSigResult.valid, false);
console.log("✔ Negative checks passed with strict fail-closed enforcement!");
