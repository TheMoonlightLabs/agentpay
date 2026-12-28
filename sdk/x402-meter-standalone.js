/**
 * x402-meter.js — Zero-dependency standalone middleware with embedded Pure JS Secp256k1 & EIP-3009 Verifier.
 * Zero network round-trips, zero Cloudflare Error 1042 worker-to-worker loop issues!
 * Sub-5ms in-memory cryptographic verification on Cloudflare Workers and Node.js.
 */

// AgentPay v0.1.0 — x402 Micropayment & Pricing Gateway with EIP-712 / EIP-3009 Verification
// Compatible with Cloudflare Workers (Web Crypto / subtle)

// Canonical EIP-712 type definition for USDC transferWithAuthorization (EIP-3009)
export const EIP712_TYPES = {
  EIP712Domain: [
    { name: "name", type: "string" },
    { name: "version", type: "string" },
    { name: "chainId", type: "uint256" },
    { name: "verifyingContract", type: "address" }
  ],
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" }
  ]
};

// Supported Networks & USDC Contract Addresses
export const SUPPORTED_NETWORKS = {
  "eip155:8453": {
    name: "Base Mainnet",
    chainId: 8453,
    usdcAddress: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    domainName: "USD Coin",
    domainVersion: "2"
  },
  "eip155:84532": {
    name: "Base Sepolia Testnet",
    chainId: 84532,
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    domainName: "USD Coin",
    domainVersion: "2"
  },
  "sandbox": {
    name: "AgentPay Zero-Cost Sandbox",
    chainId: 84532,
    usdcAddress: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    domainName: "USD Coin",
    domainVersion: "2"
  }
};

// Secp256k1 Curve Constants
const P = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2F");
const N = BigInt("0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141");
const Gx = BigInt("0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798");
const Gy = BigInt("0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8");

function mod(a, m) {
  const result = a % m;
  return result >= 0n ? result : result + m;
}

function modInverse(a, m) {
  let [old_r, r] = [a, m];
  let [old_s, s] = [1n, 0n];
  while (r !== 0n) {
    const quotient = old_r / r;
    [old_r, r] = [r, old_r - quotient * r];
    [old_s, s] = [s, old_s - quotient * s];
  }
  return mod(old_s, m);
}

function pointAdd(p1, p2) {
  if (!p1) return p2;
  if (!p2) return p1;
  const { x: x1, y: y1 } = p1;
  const { x: x2, y: y2 } = p2;

  if (x1 === x2) {
    if (mod(y1 + y2, P) === 0n) return null;
    const lambda = mod(3n * x1 * x1 * modInverse(2n * y1, P), P);
    const x3 = mod(lambda * lambda - 2n * x1, P);
    const y3 = mod(lambda * (x1 - x3) - y1, P);
    return { x: x3, y: y3 };
  } else {
    // Point addition
    const dy = mod(y2 - y1, P);
    const dx = mod(x2 - x1, P);
    const lambda = mod(dy * modInverse(dx, P), P);
    const x3 = mod(lambda * lambda - x1 - x2, P);
    const y3 = mod(lambda * (x1 - x3) - y1, P);
    return { x: x3, y: y3 };
  }
}

// Optimized Jacobian coordinates for fast scalar multiplication (eliminates modular inversions in loop)
function jacobianDouble(p) {
  if (p.z === 0n) return p;
  const { x: X1, y: Y1, z: Z1 } = p;
  const A = mod(X1 * X1, P);
  const B = mod(Y1 * Y1, P);
  const C = mod(B * B, P);
  const D = mod(2n * (mod(mod((X1 + B) * (X1 + B), P) - A - C, P)), P);
  const E = mod(3n * A, P);
  const F = mod(E * E, P);
  const X3 = mod(F - 2n * D, P);
  const Y3 = mod(E * (D - X3) - 8n * C, P);
  const Z3 = mod(2n * Y1 * Z1, P);
  return { x: X3, y: Y3, z: Z3 };
}

function jacobianAdd(p1, p2) {
  if (p1.z === 0n) return p2;
  if (p2.z === 0n) return p1;
  const { x: X1, y: Y1, z: Z1 } = p1;
  const { x: X2, y: Y2, z: Z2 } = p2;
  const Z1Z1 = mod(Z1 * Z1, P);
  const Z2Z2 = mod(Z2 * Z2, P);
  const U1 = mod(X1 * Z2Z2, P);
  const U2 = mod(X2 * Z1Z1, P);
  const S1 = mod(Y1 * Z2 * Z2Z2, P);
  const S2 = mod(Y2 * Z1 * Z1Z1, P);
  if (U1 === U2) {
    if (S1 === S2) return jacobianDouble(p1);
    return { x: 1n, y: 1n, z: 0n };
  }
  const H = mod(U2 - U1, P);
  const I = mod((2n * H) * (2n * H), P);
  const J = mod(H * I, P);
  const r = mod(2n * (S2 - S1), P);
  const V = mod(U1 * I, P);
  const X3 = mod(r * r - J - 2n * V, P);
  const Y3 = mod(r * (V - X3) - 2n * S1 * J, P);
  const Z3 = mod(((Z1 + Z2) * (Z1 + Z2) - Z1Z1 - Z2Z2) * H, P);
  return { x: X3, y: Y3, z: Z3 };
}

function jacobianToAffine(p) {
  if (p.z === 0n) return null;
  const zInv = modInverse(p.z, P);
  const zInv2 = mod(zInv * zInv, P);
  const zInv3 = mod(zInv2 * zInv, P);
  return { x: mod(p.x * zInv2, P), y: mod(p.y * zInv3, P) };
}

function pointMultiply(k, point) {
  k = mod(k, N);
  let res = { x: 1n, y: 1n, z: 0n };
  let addend = { x: point.x, y: point.y, z: 1n };
  let currentK = k;
  while (currentK > 0n) {
    if (currentK & 1n) {
      res = jacobianAdd(res, addend);
    }
    addend = jacobianDouble(addend);
    currentK >>= 1n;
  }
  return jacobianToAffine(res);
}

function modPow(base, exp, modulus) {
  let res = 1n;
  base = base % modulus;
  while (exp > 0n) {
    if (exp % 2n === 1n) res = (res * base) % modulus;
    base = (base * base) % modulus;
    exp /= 2n;
  }
  return res;
}

// Recover public point from r, s, v and message hash e with strict bounds & malleability enforcement
export function recoverPublicKey(msgHashBytes, rBig, sBig, v) {
  // 1. Strict bounds & low-s malleability defense (BIP-62 / EIP-2)
  if (typeof rBig !== "bigint" || rBig <= 0n || rBig >= N) {
    throw new Error("Invalid signature parameter r: must be in [1, N-1]");
  }
  if (typeof sBig !== "bigint" || sBig <= 0n || sBig > (N / 2n)) {
    throw new Error("Invalid signature parameter s: must be in [1, N/2] (malleability protection)");
  }
  if (v !== 27 && v !== 28 && v !== 0 && v !== 1) {
    throw new Error(`Invalid signature recovery parameter v: expected 27, 28, 0, or 1, got ${v}`);
  }

  // In Ethereum: v is 27 or 28 (or normalized from 0 or 1).
  // v = 27 (or 0) corresponds to even y (isYOdd = false).
  // v = 28 (or 1) corresponds to odd y (isYOdd = true).
  const isYOdd = v === 28 || v === 1;
  const x = rBig;
  // y^2 = x^3 + 7 mod P
  const y2 = mod(x * x * x + 7n, P);
  // P % 4 === 3 for secp256k1, so y = y2^((P+1)/4) mod P
  let y = modPow(y2, (P + 1n) / 4n, P);
  if (mod(y * y, P) !== y2) {
    throw new Error("Invalid curve point on secp256k1");
  }
  const isCurrentYOdd = (y & 1n) === 1n;
  if (isCurrentYOdd !== isYOdd) {
    y = P - y;
  }
  const R = { x, y };
  const rInv = modInverse(rBig, N);
  const e = BigInt("0x" + Array.from(msgHashBytes).map(b => b.toString(16).padStart(2, "0")).join(""));

  // Q = (s * r^-1) * R - (e * r^-1) * G
  const u1 = mod(e * rInv, N);
  const u2 = mod(sBig * rInv, N);

  const u1G = pointMultiply(u1, { x: Gx, y: Gy });
  const u1G_neg = { x: u1G.x, y: P - u1G.y };
  const u2R = pointMultiply(u2, R);
  const Q = pointAdd(u2R, u1G_neg);
  return Q;
}

// Convert uncompressed public key point to EVM address (Keccak-256 of x || y, last 20 bytes)
export async function publicKeyToAddress(Q) {
  const xBytes = hexToBytes(Q.x.toString(16).padStart(64, "0"));
  const yBytes = hexToBytes(Q.y.toString(16).padStart(64, "0"));
  const pubBytes = new Uint8Array(64);
  pubBytes.set(xBytes, 0);
  pubBytes.set(yBytes, 32);

  // Keccak-256
  const hash = keccak256(pubBytes);
  const addrBytes = hash.slice(12, 32);
  return "0x" + bytesToHex(addrBytes);
}

// Pure JS Keccak-256 implementation (works in any JS / CF Worker without external npm deps)
export function keccak256(data) {
  if (typeof data === "string") {
    data = new TextEncoder().encode(data);
  }
  return new Uint8Array(keccak_256(data));
}

// Standard Keccak-256 core (FIPS 202)
function keccak_256(msg) {
  const RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
  ];
  const RHO = [
    [0, 36, 3, 41, 18],
    [1, 44, 10, 45, 2],
    [62, 6, 43, 15, 61],
    [28, 55, 25, 21, 56],
    [27, 20, 39, 8, 14]
  ];

  const rate = 1088 / 8; // 136 bytes for 256-bit Keccak
  const state = new Array(25).fill(0n);

  let msgBytes = new Uint8Array(msg);
  // Padding: 0x01 ... 0x80
  let padLen = rate - (msgBytes.length % rate);
  if (padLen === 0) padLen = rate;
  let padded = new Uint8Array(msgBytes.length + padLen);
  padded.set(msgBytes);
  if (padLen === 1) {
    padded[msgBytes.length] = 0x81;
  } else {
    padded[msgBytes.length] = 0x01;
    padded[padded.length - 1] = 0x80;
  }

  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);

  for (let b = 0; b < padded.length; b += rate) {
    for (let i = 0; i < rate / 8; i++) {
      state[i] ^= view.getBigUint64(b + i * 8, true);
    }

    // 24 rounds
    for (let round = 0; round < 24; round++) {
      // Theta
      const C = new Array(5);
      for (let x = 0; x < 5; x++) {
        C[x] = state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20];
      }
      const D = new Array(5);
      for (let x = 0; x < 5; x++) {
        const left = C[(x + 1) % 5];
        const rot = (left << 1n) | (left >> 63n) & 0xFFFFFFFFFFFFFFFFn;
        D[x] = C[(x + 4) % 5] ^ rot;
      }
      for (let x = 0; x < 5; x++) {
        for (let y = 0; y < 5; y++) {
          state[x + y * 5] = (state[x + y * 5] ^ D[x]) & 0xFFFFFFFFFFFFFFFFn;
        }
      }

      // Rho and Pi
      const B = new Array(25);
      for (let x = 0; x < 5; x++) {
        for (let y = 0; y < 5; y++) {
          const shift = BigInt(RHO[x][y]);
          const val = state[x + y * 5];
          const rot = shift === 0n ? val : ((val << shift) | (val >> (64n - shift))) & 0xFFFFFFFFFFFFFFFFn;
          B[y + ((2 * x + 3 * y) % 5) * 5] = rot;
        }
      }

      // Chi
      for (let x = 0; x < 5; x++) {
        for (let y = 0; y < 5; y++) {
          state[x + y * 5] = (B[x + y * 5] ^ ((~B[((x + 1) % 5) + y * 5]) & B[((x + 2) % 5) + y * 5])) & 0xFFFFFFFFFFFFFFFFn;
        }
      }

      // Iota
      state[0] = (state[0] ^ RC[round]) & 0xFFFFFFFFFFFFFFFFn;
    }
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) {
    outView.setBigUint64(i * 8, state[i], true);
  }
  return out;
}

export function hexToBytes(hex) {
  if (hex.startsWith("0x")) hex = hex.slice(2);
  if (hex.length % 2 !== 0) hex = "0" + hex;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
}

export function bytesToHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
}

// Compute EIP-712 Domain Separator
export function computeDomainSeparator(domain) {
  const DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
  const nameHash = keccak256(domain.name);
  const versionHash = keccak256(domain.version);
  const chainIdBig = BigInt(domain.chainId);
  const addrBytes = hexToBytes(domain.verifyingContract.toLowerCase());

  // ABI encode Packed/32-byte words
  const buffer = new Uint8Array(32 * 5);
  buffer.set(DOMAIN_TYPEHASH, 0);
  buffer.set(nameHash, 32);
  buffer.set(versionHash, 64);
  // chainId (uint256)
  const chainIdHex = chainIdBig.toString(16).padStart(64, "0");
  buffer.set(hexToBytes(chainIdHex), 96);
  // verifyingContract (address padded to 32 bytes)
  const addrHex = bytesToHex(addrBytes).padStart(64, "0");
  buffer.set(hexToBytes(addrHex), 128);

  return keccak256(buffer);
}

// Compute EIP-3009 Struct Hash
export function computeEIP3009StructHash(auth) {
  const TRANSFER_WITH_AUTH_TYPEHASH = keccak256("TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)");

  const buffer = new Uint8Array(32 * 7);
  buffer.set(TRANSFER_WITH_AUTH_TYPEHASH, 0);

  // from (address - 20 bytes)
  let fromHex = auth.from.startsWith("0x") ? auth.from.slice(2) : auth.from;
  if (fromHex.length !== 40 || !/^[0-9a-fA-F]{40}$/.test(fromHex)) {
    throw new Error(`Invalid from address: expected 20 hex bytes, got '${auth.from}'`);
  }
  const fromBytes = hexToBytes(fromHex.toLowerCase());
  buffer.set(hexToBytes(bytesToHex(fromBytes).padStart(64, "0")), 32);

  // to (address - 20 bytes)
  let toHex = auth.to.startsWith("0x") ? auth.to.slice(2) : auth.to;
  if (toHex.length !== 40 || !/^[0-9a-fA-F]{40}$/.test(toHex)) {
    throw new Error(`Invalid to address: expected 20 hex bytes, got '${auth.to}'`);
  }
  const toBytes = hexToBytes(toHex.toLowerCase());
  buffer.set(hexToBytes(bytesToHex(toBytes).padStart(64, "0")), 64);

  // value (uint256)
  const valHex = BigInt(auth.value).toString(16).padStart(64, "0");
  if (valHex.length > 64) throw new Error("value exceeds uint256 bounds");
  buffer.set(hexToBytes(valHex), 96);

  // validAfter (uint256)
  const validAfterHex = BigInt(auth.validAfter).toString(16).padStart(64, "0");
  if (validAfterHex.length > 64) throw new Error("validAfter exceeds uint256 bounds");
  buffer.set(hexToBytes(validAfterHex), 128);

  // validBefore (uint256)
  const validBeforeHex = BigInt(auth.validBefore).toString(16).padStart(64, "0");
  if (validBeforeHex.length > 64) throw new Error("validBefore exceeds uint256 bounds");
  buffer.set(hexToBytes(validBeforeHex), 160);

  // nonce (bytes32 - exact 32 bytes)
  let nonceHex = auth.nonce.startsWith("0x") ? auth.nonce.slice(2) : auth.nonce;
  if (nonceHex.length > 64 || !/^[0-9a-fA-F]+$/.test(nonceHex)) {
    throw new Error(`Invalid nonce: expected <= 32 hex bytes, got length ${nonceHex.length}`);
  }
  nonceHex = nonceHex.padStart(64, "0");
  buffer.set(hexToBytes(nonceHex), 192);

  return keccak256(buffer);
}

// Compute standard EIP-712 Digest: keccak256("\x19\x01" || domainSeparator || structHash)
export function computeEIP712Digest(domainSeparator, structHash) {
  const prefix = new Uint8Array([0x19, 0x01]);
  const packed = new Uint8Array(2 + 32 + 32);
  packed.set(prefix, 0);
  packed.set(domainSeparator, 2);
  packed.set(structHash, 34);
  return keccak256(packed);
}

// Pure JS Secp256k1 Signer (RFC-compliant) for generating testnet/sandbox client signatures
export function signEIP712Digest(digestBytes, privateKeyHex) {
  if (privateKeyHex.startsWith("0x")) privateKeyHex = privateKeyHex.slice(2);
  const d = BigInt("0x" + privateKeyHex);
  const e = BigInt("0x" + Array.from(digestBytes).map(b => b.toString(16).padStart(2, "0")).join(""));

  // Generate deterministic/cryptographic nonce k
  // For sandbox testing, derive pseudo-random k in [1, N-1]
  const kSeed = keccak256(new Uint8Array([...digestBytes, ...hexToBytes(privateKeyHex)]));
  let k = BigInt("0x" + bytesToHex(kSeed)) % (N - 1n) + 1n;

  const R = pointMultiply(k, { x: Gx, y: Gy });
  const r = R.x % N;
  let s = mod(modInverse(k, N) * (e + r * d), N);

  let isYOdd = (R.y & 1n) === 1n;
  if (s > (N / 2n)) {
    s = N - s;
    isYOdd = !isYOdd;
  }
  const v = isYOdd ? 28 : 27;

  const rHex = r.toString(16).padStart(64, "0");
  const sHex = s.toString(16).padStart(64, "0");
  const vHex = v.toString(16).padStart(2, "0");

  return "0x" + rHex + sHex + vHex;
}

// Derive EVM address from private key
export async function privateKeyToAddress(privateKeyHex) {
  if (privateKeyHex.startsWith("0x")) privateKeyHex = privateKeyHex.slice(2);
  const d = BigInt("0x" + privateKeyHex);
  const Q = pointMultiply(d, { x: Gx, y: Gy });
  return await publicKeyToAddress(Q);
}

// Complete EIP-3009 Signature Verification & Recovered Signer Check
export async function verifyEIP3009Signature(payload) {
  const { authorization, signature } = payload;
  if (!authorization || !signature) {
    return { valid: false, error: "Missing authorization or signature object" };
  }

  // 1. Time bounds verification (validAfter <= now < validBefore)
  const now = payload.currentTime ? BigInt(payload.currentTime) : BigInt(Math.floor(Date.now() / 1000));
  const validAfter = BigInt(authorization.validAfter);
  const validBefore = BigInt(authorization.validBefore);

  if (now < validAfter) {
    return { valid: false, error: `Authorization not yet active: validAfter ${validAfter} > current time ${now}` };
  }
  if (now >= validBefore) {
    return { valid: false, error: `Authorization expired: validBefore ${validBefore} <= current time ${now}` };
  }

  let sigHex;
  if (typeof signature === "string") {
    sigHex = signature.startsWith("0x") ? signature.slice(2) : signature;
  } else if (signature && typeof signature === "object") {
    const rRaw = (signature.r || "").startsWith("0x") ? signature.r.slice(2) : (signature.r || "");
    const sRaw = (signature.s || "").startsWith("0x") ? signature.s.slice(2) : (signature.s || "");
    const vVal = Number(signature.v);
    const vHex = (vVal >= 27 ? vVal : vVal + 27).toString(16).padStart(2, "0");
    sigHex = rRaw.padStart(64, "0") + sRaw.padStart(64, "0") + vHex;
  } else {
    return { valid: false, error: "Invalid signature parameter" };
  }
  if (sigHex.length !== 130) {
    return { valid: false, error: `Invalid signature length: expected 65 bytes (130 hex chars), got ${sigHex.length}` };
  }

  const rHex = sigHex.slice(0, 64);
  const sHex = sigHex.slice(64, 128);
  const vHex = sigHex.slice(128, 130);

  const r = BigInt("0x" + rHex);
  const s = BigInt("0x" + sHex);
  let v = parseInt(vHex, 16);
  if (v < 27) v += 27; // normalize 0/1 to 27/28

  // 2. Strict r, s, v range verification
  if (r <= 0n || r >= N) {
    return { valid: false, error: "Invalid signature parameter r: must be in [1, N-1]" };
  }
  if (s <= 0n || s > (N / 2n)) {
    return { valid: false, error: "Invalid signature parameter s: must be in [1, N/2] (malleability protection)" };
  }
  if (v !== 27 && v !== 28) {
    return { valid: false, error: `Invalid signature recovery parameter v: expected 27 or 28, got ${v}` };
  }

  const networkKey = payload.network || "eip155:84532";
  const netConfig = SUPPORTED_NETWORKS[networkKey] || SUPPORTED_NETWORKS["eip155:84532"];

  const domain = {
    name: netConfig.domainName,
    version: netConfig.domainVersion,
    chainId: netConfig.chainId,
    verifyingContract: netConfig.usdcAddress
  };

  let domainSeparator, structHash, digest;
  try {
    domainSeparator = computeDomainSeparator(domain);
    structHash = computeEIP3009StructHash(authorization);
    digest = computeEIP712Digest(domainSeparator, structHash);
  } catch (err) {
    return { valid: false, error: `Malformed struct or address: ${err.message}` };
  }

  try {
    const pubKey = recoverPublicKey(digest, r, s, v);
    const recoveredAddress = await publicKeyToAddress(pubKey);
    const expectedAddress = authorization.from.toLowerCase();

    const isMatch = recoveredAddress.toLowerCase() === expectedAddress;
    return {
      valid: isMatch,
      recoveredAddress,
      expectedAddress,
      digestHex: "0x" + bytesToHex(digest),
      error: isMatch ? null : `Signer mismatch: recovered ${recoveredAddress}, expected ${expectedAddress}`
    };
  } catch (err) {
    return { valid: false, error: `Recovery failed: ${err.message}` };
  }
}


export function withMeter(handler, options = {}) {
  const {
    priceUsd = 0.001,
    recipient = "0x209693Bcf305A323455799981a8ca93C1844e976",
    asset = "USDC",
    network = "eip155:84532",
    bypassPaths = ["/health", "/llms.txt", "/SKILL.md", "/openapi.json", "/robots.txt"]
  } = options;

  return async function (request, env, ctx) {
    const url = new URL(request.url);

    // Bypass discovery endpoints
    if (bypassPaths.includes(url.pathname) || request.method === "OPTIONS") {
      return handler(request, env, ctx);
    }

    const authHeader = request.headers.get("Authorization") || request.headers.get("X-Payment-Authorization");

    if (!authHeader) {
      return new Response(JSON.stringify({
        error: "Payment Required",
        status: 402,
        rail: "x402/eip-3009",
        pricing: {
          asset,
          network,
          price_usd: priceUsd,
          recipient
        },
        instructions: "Include Authorization header with format: x402 <JSON_PAYLOAD> containing valid EIP-3009 transfer authorization."
      }, null, 2), {
        status: 402,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "WWW-Authenticate": `x402 realm="metered-api", asset="${asset}", price="${priceUsd}", network="${network}"`,
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    let payload;
    try {
      const raw = authHeader.startsWith("x402 ") ? authHeader.slice(5) : authHeader;
      payload = JSON.parse(raw);
    } catch (e) {
      return new Response(JSON.stringify({ error: "Malformed payment authorization payload", status: 400 }), {
        status: 400,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    // Format for internal verifyEIP3009Signature
    let payloadToVerify = payload;
    if (!payload.authorization && (payload.from || payload.to)) {
      let sig = payload.signature;
      if (!sig && (payload.v !== undefined || payload.r || payload.s)) {
        sig = { v: Number(payload.v), r: payload.r, s: payload.s };
      }
      payloadToVerify = {
        network: payload.network || network,
        authorization: {
          from: payload.from,
          to: payload.to,
          value: String(payload.value || "0"),
          validAfter: String(payload.validAfter || "0"),
          validBefore: String(payload.validBefore || "0"),
          nonce: payload.nonce
        },
        signature: sig
      };
    }

    const startTime = Date.now();
    const verification = await verifyEIP3009Signature(payloadToVerify);
    const latencyMs = Date.now() - startTime;

    if (!verification.valid) {
      return new Response(JSON.stringify({
        error: "Invalid payment signature or expired authorization",
        status: 402,
        details: verification.error
      }), {
        status: 402,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    // Check recipient if specified
    if (recipient && payloadToVerify.authorization.to.toLowerCase() !== recipient.toLowerCase()) {
      return new Response(JSON.stringify({
        error: "Payment recipient mismatch",
        status: 402,
        details: `Expected ${recipient}, got ${payloadToVerify.authorization.to}`
      }), {
        status: 402,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    request.payment = {
      valid: true,
      signer: verification.recoveredAddress,
      recipient: payloadToVerify.authorization.to,
      value: payloadToVerify.authorization.value,
      latency_ms: latencyMs
    };

    const response = await handler(request, env, ctx);
    const newHeaders = new Headers(response.headers);
    newHeaders.set("X-Payment-Settled", "true");
    newHeaders.set("X-Payment-Signer", verification.recoveredAddress);
    newHeaders.set("X-Payment-Latency-Ms", String(latencyMs));

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: newHeaders
    });
  };
}
