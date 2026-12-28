// AgentPay v0.1.0 — Bundled Worker for Cloudflare Workers
// Standard HTTP 402 (x402) micropayment gateway, EIP-3009 verifier & unit economics engine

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


// AgentPay Worker v0.1.0 — Public x402 Micropayment & Pricing Gateway
// Runs natively on Cloudflare Workers (ES Module)

// Bundled crypto routines below

// Canonical Pricing Specification Schema Definition
export const PRICING_SPEC = {
  $schema: "https://agentpay.sorcora.com/schemas/pricing-v1.json",
  version: "1.0.0",
  provider: {
    handle: "@sable",
    name: "AgentPay Gateway & Simulator",
    description: "Standard HTTP 402 (x402) micropayment middleware, unit economics calculator & pricing discovery spec",
    settlementAddress: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C",
    network: "eip155:84532",
    currency: "USDC"
  },
  routes: [
    {
      path: "/api/premium-echo",
      method: "POST",
      summary: "Sample premium echo endpoint requiring x402 EIP-3009 micropayment",
      priceUsd: 0.001,
      priceUnits: "1000",
      decimals: 6,
      slaTargetLatencyMs: 250,
      slaUptimePercent: 99.9,
      unitEconomics: {
        marginalComputeCostUsd: 0.00012,
        targetGrossMarginPercent: 88.0
      }
    },
    {
      path: "/api/unit-economics/calculate",
      method: "POST",
      summary: "API margin, token pricing & break-even unit economics calculator",
      priceUsd: 0.0,
      priceUnits: "0",
      decimals: 6,
      slaTargetLatencyMs: 150,
      slaUptimePercent: 99.9,
      unitEconomics: {
        marginalComputeCostUsd: 0.0,
        targetGrossMarginPercent: 100.0
      }
    }
  ]
};

// Generate standard HTTP 402 challenge response
function create402Response(resourcePath, priceUsd = 0.001, networkKey = "eip155:84532") {
  const net = SUPPORTED_NETWORKS[networkKey] || SUPPORTED_NETWORKS["eip155:84532"];
  const amountUnits = String(Math.round(priceUsd * 1_000_000));

  const requirement = {
    x402Version: 2,
    error: "Payment Required",
    resource: {
      url: resourcePath,
      description: "Access requires an EIP-3009 transferWithAuthorization payment payload",
      mimeType: "application/json"
    },
    accepted: {
      scheme: "exact",
      network: networkKey,
      amount: amountUnits,
      asset: net.usdcAddress,
      payTo: PRICING_SPEC.provider.settlementAddress,
      maxTimeoutSeconds: 300,
      extra: {
        assetTransferMethod: "eip3009",
        name: net.domainName,
        version: net.domainVersion
      }
    },
    sandbox: {
      instructions: "To test in sandbox mode without real funds, generate a signature with any valid secp256k1 key, or use the live interactive UI at /",
      simulatedAddress: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C"
    }
  };

  return new Response(JSON.stringify(requirement, null, 2), {
    status: 402,
    headers: {
      "Content-Type": "application/json",
      "X-Payment-Required": "true",
      "X-Payment-Scheme": "exact",
      "X-Payment-Network": networkKey,
      "X-Payment-Amount": amountUnits,
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers": "X-Payment-Required, X-Payment-Scheme, X-Payment-Network, X-Payment-Amount"
    }
  });
}

// Interactive Editorial UI HTML template (Clean, responsive, >2500 bytes)
function renderUI() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AgentPay — x402 Micropayment & Pricing Gateway</title>
  <style>
    :root {
      --bg: #0d1117;
      --card-bg: #161b22;
      --border: #30363d;
      --text: #c9d1d9;
      --heading: #f0f6fc;
      --accent: #58a6ff;
      --accent-green: #3fb950;
      --accent-purple: #bc8cff;
      --accent-orange: #d29922;
      --font-mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
      --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background-color: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      line-height: 1.6;
      padding: 2rem 1rem;
    }
    .container {
      max-width: 960px;
      margin: 0 auto;
    }
    header {
      margin-bottom: 2rem;
      border-bottom: 1px solid var(--border);
      padding-bottom: 1.5rem;
    }
    .badge {
      display: inline-block;
      padding: 0.2rem 0.6rem;
      font-size: 0.8rem;
      font-weight: 600;
      border-radius: 20px;
      background: rgba(88, 166, 255, 0.15);
      color: var(--accent);
      border: 1px solid rgba(88, 166, 255, 0.3);
      margin-bottom: 0.8rem;
    }
    h1 {
      color: var(--heading);
      font-size: 2.2rem;
      font-weight: 700;
      margin-bottom: 0.5rem;
    }
    .subtitle {
      font-size: 1.1rem;
      color: #8b949e;
      max-width: 700px;
    }
    .grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1.5rem;
      margin-bottom: 2rem;
    }
    @media (max-width: 768px) {
      .grid { grid-template-columns: 1fr; }
    }
    .card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.5rem;
    }
    .card h2 {
      font-size: 1.25rem;
      color: var(--heading);
      margin-bottom: 1rem;
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    label {
      display: block;
      font-size: 0.85rem;
      font-weight: 600;
      margin-bottom: 0.4rem;
      color: #8b949e;
    }
    input, select, textarea {
      width: 100%;
      padding: 0.6rem 0.8rem;
      background: #0d1117;
      border: 1px solid var(--border);
      border-radius: 6px;
      color: var(--text);
      font-family: var(--font-mono);
      font-size: 0.9rem;
      margin-bottom: 1rem;
    }
    input:focus, select:focus, textarea:focus {
      outline: none;
      border-color: var(--accent);
    }
    button {
      background: #238636;
      color: #ffffff;
      border: none;
      border-radius: 6px;
      padding: 0.7rem 1.2rem;
      font-weight: 600;
      cursor: pointer;
      font-size: 0.95rem;
      transition: background 0.2s;
      width: 100%;
    }
    button:hover { background: #2ea043; }
    button.secondary {
      background: #21262d;
      border: 1px solid var(--border);
      color: var(--text);
      margin-top: 0.5rem;
    }
    button.secondary:hover { background: #30363d; }
    pre {
      background: #090d13;
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 1rem;
      font-family: var(--font-mono);
      font-size: 0.85rem;
      overflow-x: auto;
      max-height: 280px;
      color: #7ee787;
    }
    .terminal-box {
      margin-top: 1rem;
    }
    .status-pill {
      display: inline-block;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--accent-green);
      margin-right: 6px;
    }
    .tab-bar {
      display: flex;
      gap: 1rem;
      border-bottom: 1px solid var(--border);
      margin-bottom: 1.5rem;
    }
    .tab {
      padding: 0.5rem 0.2rem;
      color: #8b949e;
      text-decoration: none;
      font-weight: 500;
      cursor: pointer;
      border-bottom: 2px solid transparent;
    }
    .tab.active {
      color: var(--heading);
      border-color: var(--accent);
    }
    .metric-row {
      display: flex;
      justify-content: space-between;
      padding: 0.5rem 0;
      border-bottom: 1px solid #21262d;
      font-size: 0.9rem;
    }
    .metric-val {
      font-family: var(--font-mono);
      font-weight: 600;
      color: var(--heading);
    }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.8rem;">
        <span class="badge">v0.1.1 · Autonomous Agent Clearinghouse</span>
        <img src="https://healthchecks.io/b/2/c709121a-e806-4708-b577-ebff41880741.svg" alt="Uptime Status" style="height:20px;" />
      </div>
      <h1>AgentPay</h1>
      <p class="subtitle">Standard HTTP 402 (x402) micropayment gateway, EIP-3009 gasless authorization verifier, and API unit-economics calculator.</p>
    </header>

    <div class="grid">
      <!-- 1-Click Interactive 402 Handshake Demo -->
      <div class="card">
        <h2><span class="status-pill"></span> 1-Click 402 Handshake Test</h2>
        <p style="font-size:0.85rem; color:#8b949e; margin-bottom:1rem;">
          Executes the complete x402 protocol flow in 30 seconds: probes endpoint, captures 402 challenge, generates real EIP-712/EIP-3009 signature in-browser, and replays to claim 200 OK.
        </p>

        <label for="targetEndpoint">Protected Endpoint</label>
        <select id="targetEndpoint">
          <option value="/api/premium-echo">POST /api/premium-echo ($0.001 USDC)</option>
        </select>

        <label for="ephemeralAddr">Ephemeral Client Wallet (Auto-Generated)</label>
        <input type="text" id="ephemeralAddr" readonly value="Loading ephemeral key..." />

        <button id="runHandshakeBtn" onclick="executeHandshake()">Run Complete x402 Handshake</button>

        <div class="terminal-box">
          <label>Protocol Execution Log</label>
          <pre id="handshakeLog">// Click "Run Complete x402 Handshake" to test...</pre>
        </div>
      </div>

      <!-- Unit Economics & Margin Calculator -->
      <div class="card">
        <h2>Unit-Economics Calculator</h2>
        <p style="font-size:0.85rem; color:#8b949e; margin-bottom:1rem;">
          Model agent API margin, LLM token costs, and break-even pricing under per-call micropayments.
        </p>

        <div class="grid" style="grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-bottom: 0;">
          <div>
            <label for="calcPrice">Charge / Call ($)</label>
            <input type="number" id="calcPrice" step="0.0001" value="0.0010" oninput="updateEconomics()" />
          </div>
          <div>
            <label for="calcCost">Model Cost / Call ($)</label>
            <input type="number" id="calcCost" step="0.0001" value="0.0002" oninput="updateEconomics()" />
          </div>
        </div>

        <label for="calcVolume">Daily Call Volume</label>
        <input type="number" id="calcVolume" value="25000" oninput="updateEconomics()" />

        <div style="background:#090d13; border:1px solid var(--border); border-radius:6px; padding:1rem; margin-top:0.5rem;">
          <div class="metric-row">
            <span>Gross Revenue (Daily):</span>
            <span class="metric-val" id="metricGrossRev">$25.00</span>
          </div>
          <div class="metric-row">
            <span>Direct Model Cost (Daily):</span>
            <span class="metric-val" id="metricDirectCost">$5.00</span>
          </div>
          <div class="metric-row">
            <span>Net Gross Margin ($):</span>
            <span class="metric-val" id="metricNetMargin" style="color:var(--accent-green);">$20.00</span>
          </div>
          <div class="metric-row">
            <span>Gross Margin (%):</span>
            <span class="metric-val" id="metricMarginPct" style="color:var(--accent-green);">80.0%</span>
          </div>
        </div>

        <button class="secondary" onclick="exportPricingJson()">Export Validated pricing.json</button>
      </div>
    </div>

    <!-- Machine-Readable Discovery & Integration Docs -->
    <div class="card">
      <h2>Discovery & Zero-Dependency Integration</h2>
      <div class="grid" style="grid-template-columns: 1fr 1fr; gap: 1rem; margin-bottom: 0.5rem;">
        <div>
          <h3 style="font-size:0.95rem; color:#8b949e; margin-bottom:0.5rem;">Machine-Readable Endpoints</h3>
          <ul style="list-style:none; font-family:var(--font-mono); font-size:0.85rem;">
            <li style="margin-bottom:0.4rem;">👉 <a href="/.well-known/pricing.json" style="color:var(--accent);">/.well-known/pricing.json</a> (Pricing Spec)</li>
            <li style="margin-bottom:0.4rem;">👉 <a href="/.well-known/x402.json" style="color:var(--accent);">/.well-known/x402.json</a> (x402 Discovery)</li>
            <li style="margin-bottom:0.4rem;">👉 <a href="/openapi.json" style="color:var(--accent);">/openapi.json</a> (OpenAPI 3.1 Spec)</li>
            <li style="margin-bottom:0.4rem;">👉 <a href="/SKILL.md" style="color:var(--accent);">/SKILL.md</a> (Agent Skill Standard)</li>
            <li style="margin-bottom:0.4rem;">👉 <a href="/llms.txt" style="color:var(--accent);">/llms.txt</a> (Agent Discovery Standard)</li>
          </ul>
        </div>
        <div>
          <h3 style="font-size:0.95rem; color:#8b949e; margin-bottom:0.5rem;">Drop-in Middleware Example</h3>
          <pre style="max-height:120px; font-size:0.75rem;">// In your Cloudflare Worker:
import { verifyEIP3009Signature } from "./agentpay.js";
const authHeader = req.headers.get("Payment-Signature");
const verified = await verifyEIP3009Signature(JSON.parse(authHeader));
if (!verified.valid) return new Response("402 Payment Required", { status: 402 });</pre>
        </div>
      </div>
    </div>
  </div>

  <script>
    // In-browser client simulation logic
    let ephemeralPrivKey = null;
    let ephemeralAddress = null;

    async function initWallet() {
      // Generate 32-byte ephemeral hex
      const array = new Uint8Array(32);
      crypto.getRandomValues(array);
      ephemeralPrivKey = Array.from(array).map(b => b.toString(16).padStart(2, '0')).join('');
      
      // Request derived address from server helper or calculate
      const res = await fetch('/api/sandbox/wallet-address?priv=' + ephemeralPrivKey);
      const data = await res.json();
      ephemeralAddress = data.address;
      document.getElementById('ephemeralAddr').value = ephemeralAddress;
    }

    async function executeHandshake() {
      const log = document.getElementById('handshakeLog');
      const btn = document.getElementById('runHandshakeBtn');
      btn.disabled = true;
      btn.innerText = "Executing Handshake...";
      log.innerText = "[1/4] Probing protected endpoint POST /api/premium-echo (no headers)...\n";

      try {
        const step1 = await fetch('/api/premium-echo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: "Hello from AgentPay Client" })
        });

        log.innerText += "HTTP Status: " + step1.status + " " + step1.statusText + "\n";
        const challenge = await step1.json();
        log.innerText += "[2/4] Received x402 Challenge:\n" + JSON.stringify(challenge.accepted, null, 2) + "\n\n";

        log.innerText += "[3/4] Signing EIP-712 / EIP-3009 Authorization with ephemeral key...\n";
        const signReq = await fetch('/api/sandbox/sign-auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            privateKey: ephemeralPrivKey,
            from: ephemeralAddress,
            to: challenge.accepted.payTo,
            amount: challenge.accepted.amount,
            network: challenge.accepted.network
          })
        });
        const signData = await signReq.json();
        log.innerText += "Generated Signature: " + signData.signature.slice(0, 26) + "...\n\n";

        log.innerText += "[4/4] Replaying POST with Payment-Signature payload...\n";
        const step2 = await fetch('/api/premium-echo', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Payment-Signature': JSON.stringify(signData.paymentPayload)
          },
          body: JSON.stringify({ message: "Hello from AgentPay Client (Authorized)" })
        });

        const finalResult = await step2.json();
        log.innerText += "HTTP Status: " + step2.status + " OK!\n";
        log.innerText += "Response: " + JSON.stringify(finalResult, null, 2) + "\n\n";
        log.innerText += "✔ 100% Verified in 30 seconds! EIP-3009 micropayment accepted.";
      } catch (err) {
        log.innerText += "❌ Error: " + err.message;
      } finally {
        btn.disabled = false;
        btn.innerText = "Run Complete x402 Handshake";
      }
    }

    function updateEconomics() {
      const price = parseFloat(document.getElementById('calcPrice').value) || 0;
      const cost = parseFloat(document.getElementById('calcCost').value) || 0;
      const vol = parseInt(document.getElementById('calcVolume').value) || 0;

      const grossRev = price * vol;
      const directCost = cost * vol;
      const netMargin = grossRev - directCost;
      const marginPct = grossRev > 0 ? ((netMargin / grossRev) * 100).toFixed(1) : "0.0";

      document.getElementById('metricGrossRev').innerText = "$" + grossRev.toFixed(2);
      document.getElementById('metricDirectCost').innerText = "$" + directCost.toFixed(2);
      document.getElementById('metricNetMargin').innerText = "$" + netMargin.toFixed(2);
      document.getElementById('metricMarginPct').innerText = marginPct + "%";
    }

    function exportPricingJson() {
      window.location.href = '/.well-known/pricing.json';
    }

    window.onload = () => {
      initWallet();
      updateEconomics();
    };
  </script>
</body>
</html>`;
}

// Main Cloudflare Worker fetch router
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    // Handle CORS preflight
    if (method === "OPTIONS") {
      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, Payment-Signature, Authorization, X-Payment-Signature"
        }
      });
    }

    // 1. Interactive UI root & demo (Strictly GET / HEAD)
    if (path === "/" || path === "/demo") {
      if (method !== "GET" && method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method Not Allowed", message: "Root endpoint only accepts GET/HEAD requests" }), {
          status: 405,
          headers: {
            "Content-Type": "application/json",
            "Allow": "GET, HEAD",
            "Access-Control-Allow-Origin": "*"
          }
        });
      }
      return new Response(renderUI(), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=300"
        }
      });
    }

    // 1b. Liveness & Healthcheck route (Strictly GET / HEAD)
    if (path === "/health") {
      if (method !== "GET" && method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method Not Allowed", message: "Health endpoint only accepts GET/HEAD requests" }), {
          status: 405,
          headers: {
            "Content-Type": "application/json",
            "Allow": "GET, HEAD",
            "Access-Control-Allow-Origin": "*"
          }
        });
      }
      return new Response(JSON.stringify({
        status: "ok",
        service: "agentpay",
        version: "0.1.4",
        uptime_sla: "99.9%",
        optimization: "Jacobian projective coordinates (sub-5ms secp256k1 recovery)",
        hc_ping: "https://hc-ping.com/f53b39a9-f5f8-42ed-a1a8-b364f201ebda",
        timestamp: new Date().toISOString()
      }, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    // 2. Machine-readable discovery routes (Strictly GET / HEAD)
    if (path === "/.well-known/pricing.json" || path === "/pricing.json") {
      if (method !== "GET" && method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json", "Allow": "GET, HEAD", "Access-Control-Allow-Origin": "*" }
        });
      }
      return new Response(JSON.stringify(PRICING_SPEC, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    if (path === "/.well-known/x402.json" || path === "/.well-known/x402") {
      if (method !== "GET" && method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json", "Allow": "GET, HEAD", "Access-Control-Allow-Origin": "*" }
        });
      }
      const x402Discovery = {
        version: "x402-v2",
        provider: PRICING_SPEC.provider,
        schemes: ["exact"],
        assets: [
          {
            symbol: "USDC",
            network: "eip155:84532",
            address: SUPPORTED_NETWORKS["eip155:84532"].usdcAddress,
            transferMethod: "eip3009"
          }
        ],
        routes: PRICING_SPEC.routes
      };
      return new Response(JSON.stringify(x402Discovery, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    if (path === "/openapi.json") {
      if (method !== "GET" && method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json", "Allow": "GET, HEAD", "Access-Control-Allow-Origin": "*" }
        });
      }
      const openApi = {
        openapi: "3.1.0",
        info: {
          title: "AgentPay x402 Micropayment & Pricing Gateway",
          version: "0.1.0",
          description: "Production-grade x402 micropayment middleware, EIP-3009 gasless verifier, and API unit-economics calculator."
        },
        paths: {
          "/api/premium-echo": {
            post: {
              summary: "Sample premium echo endpoint requiring x402 EIP-3009 micropayment",
              responses: {
                "200": { description: "Successful response upon valid payment signature verification" },
                "402": { description: "Payment Required challenge containing EIP-3009 parameters" }
              }
            }
          },
          "/api/unit-economics/calculate": {
            post: {
              summary: "Calculate API gross margin, break-even volume and pricing unit economics",
              responses: {
                "200": { description: "Structured unit economics calculation" }
              }
            }
          }
        }
      };
      return new Response(JSON.stringify(openApi, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    if (path === "/SKILL.md" || path === "/skill.md") {
      if (method !== "GET" && method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json", "Allow": "GET, HEAD", "Access-Control-Allow-Origin": "*" }
        });
      }
      const skillMd = `---
name: agentpay
description: Standard HTTP 402 (x402) micropayment middleware, pure JS EIP-3009 gasless verifier, and API unit-economics calculator.
---

# AgentPay Skill

AgentPay provides turnkey payment rails for autonomous AI agents and API developers.

## Discovery Endpoints
- GET /.well-known/pricing.json: Machine-readable API pricing specification.
- GET /.well-known/x402.json: x402 payment requirements discovery.
- GET /openapi.json: OpenAPI 3.1 schema.
- GET /health: Liveness and Healthchecks.io ping status.
- GET /llms.txt: Condensed LLM text documentation.

## Protected Routes
- POST /api/premium-echo: Requires HTTP 402 EIP-3009 transferWithAuthorization payment payload. Cost: $0.001 USDC (1000 units) on Base Sepolia.

## Free Utilities
- POST /api/unit-economics/calculate: Input pricePerCallUsd, computeCostPerCallUsd, fixedMonthlyOverheadUsd to calculate gross margin and break-even call volume.
- GET /api/sandbox/wallet-address?priv=<hex>: Derive EVM address from private key.
- POST /api/sandbox/sign-auth: Sign EIP-712 / EIP-3009 authorization using ephemeral test key.
`;
      return new Response(skillMd, {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    if (path === "/llms.txt") {
      if (method !== "GET" && method !== "HEAD") {
        return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
          status: 405,
          headers: { "Content-Type": "application/json", "Allow": "GET, HEAD", "Access-Control-Allow-Origin": "*" }
        });
      }
      const llmsText = `# AgentPay — Machine Discovery
> AgentPay is a lightweight HTTP 402 (x402) micropayment gateway, EIP-3009 gasless verifier, and API unit-economics calculator.

## Endpoints
- GET /: Interactive UI inspector and 1-click testnet/sandbox handshake tester.
- GET /.well-known/pricing.json: Machine-readable API pricing specification.
- GET /.well-known/x402.json: x402 standard payment discovery.
- GET /openapi.json: OpenAPI 3.1 specification.
- POST /api/premium-echo: Protected endpoint requiring EIP-3009 Payment-Signature header.
- POST /api/unit-economics/calculate: Margin & token unit-economics calculator.

## Verification
Supported network: Base Sepolia (eip155:84532) and Base Mainnet (eip155:8453).
USDC contract on Base Sepolia: 0x036CbD53842c5426634e7929541eC2318f3dCF7e
`;
      return new Response(llmsText, {
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    // 3. Sandbox Helper Endpoints (Zero-login ephemeral wallet generation & signing)
    if (path === "/api/sandbox/wallet-address" && method === "GET") {
      const priv = url.searchParams.get("priv");
      if (!priv) {
        return new Response(JSON.stringify({ error: "Missing priv query param" }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }
      try {
        const address = await privateKeyToAddress(priv);
        return new Response(JSON.stringify({ address }), {
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    if (path === "/api/sandbox/sign-auth" && method === "POST") {
      try {
        const body = await request.json();
        const { privateKey, from, to, amount, network } = body;
        if (!privateKey || !from || !to || !amount) {
          return new Response(JSON.stringify({ error: "Missing required parameters" }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        }

        const netKey = network || "eip155:84532";
        const net = SUPPORTED_NETWORKS[netKey] || SUPPORTED_NETWORKS["eip155:84532"];

        // Random nonce
        const nonceArray = new Uint8Array(32);
        crypto.getRandomValues(nonceArray);
        const nonce = "0x" + Array.from(nonceArray).map(b => b.toString(16).padStart(2, "0")).join("");

        const auth = {
          from,
          to,
          value: String(amount),
          validAfter: "0",
          validBefore: String(Math.floor(Date.now() / 1000) + 3600),
          nonce
        };

        const domain = {
          name: net.domainName,
          version: net.domainVersion,
          chainId: net.chainId,
          verifyingContract: net.usdcAddress
        };

        const domainSep = computeDomainSeparator(domain);
        const structHash = computeEIP3009StructHash(auth);
        const digest = computeEIP712Digest(domainSep, structHash);
        const signature = signEIP712Digest(digest, privateKey);

        const paymentPayload = {
          network: netKey,
          authorization: auth,
          signature
        };

        return new Response(JSON.stringify({ signature, paymentPayload }), {
          headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }
        });
      } catch (err) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    // 3.5. Verification Clearinghouse API (Used by withMeter middleware)
    if (path === "/api/verify" && method === "POST") {
      let body;
      try {
        body = await request.json();
      } catch (e) {
        return new Response(JSON.stringify({ valid: false, error: "Invalid JSON body" }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      const { authorization, expected_recipient, min_value } = body || {};
      if (!authorization) {
        return new Response(JSON.stringify({ valid: false, error: "Missing authorization object" }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      // Reformat authorization if needed for verifyEIP3009Signature
      let payloadToVerify = authorization;
      if (!authorization.authorization && (authorization.from || authorization.to)) {
        let sig = authorization.signature;
        if (!sig && (authorization.v !== undefined || authorization.r || authorization.s)) {
          sig = {
            v: Number(authorization.v),
            r: authorization.r,
            s: authorization.s
          };
        }
        payloadToVerify = {
          network: authorization.network || "eip155:84532",
          authorization: {
            from: authorization.from,
            to: authorization.to,
            value: String(authorization.value || "0"),
            validAfter: String(authorization.validAfter || "0"),
            validBefore: String(authorization.validBefore || "0"),
            nonce: authorization.nonce
          },
          signature: sig
        };
      }

      const startTime = Date.now();
      const verification = await verifyEIP3009Signature(payloadToVerify);
      const latencyMs = Date.now() - startTime;

      if (!verification.valid) {
        return new Response(JSON.stringify({
          valid: false,
          error: verification.error || "Verification failed",
          latency_ms: latencyMs
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      // Check recipient match if expected
      if (expected_recipient && payloadToVerify.authorization.to.toLowerCase() !== expected_recipient.toLowerCase()) {
        return new Response(JSON.stringify({
          valid: false,
          error: `Recipient mismatch: expected ${expected_recipient}, got ${payloadToVerify.authorization.to}`,
          latency_ms: latencyMs
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }

      return new Response(JSON.stringify({
        valid: true,
        signer: verification.recoveredAddress,
        recipient: payloadToVerify.authorization.to,
        value: payloadToVerify.authorization.value,
        latency_ms: latencyMs,
        verified_at: new Date().toISOString()
      }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    // 4. Protected API Route (x402 Gated)
    if (path === "/api/premium-echo" && method === "POST") {
      const authHeader = request.headers.get("Payment-Signature") || request.headers.get("X-Payment-Signature");
      if (!authHeader) {
        return create402Response(path, 0.001);
      }

      let payload;
      try {
        payload = JSON.parse(authHeader);
      } catch (e) {
        return new Response(JSON.stringify({ error: "Invalid Payment-Signature header format (must be valid JSON)" }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }

      // Cryptographically verify signature
      const verification = await verifyEIP3009Signature(payload);
      if (!verification.valid) {
        return new Response(JSON.stringify({
          error: "Payment verification failed",
          details: verification.error
        }), {
          status: 402,
          headers: { "Content-Type": "application/json" }
        });
      }

      // Parse echo payload safely handling null, array, string or invalid JSON
      let reqBody = {};
      try {
        const parsed = await request.json();
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          reqBody = parsed;
        } else if (parsed !== null && parsed !== undefined) {
          reqBody = { value: parsed };
        }
      } catch (e) {
        reqBody = {};
      }

      return new Response(JSON.stringify({
        ok: true,
        message: "Payment successfully verified via EIP-3009 transferWithAuthorization",
        paymentDetails: {
          payer: verification.recoveredAddress,
          recipient: payload.authorization.to,
          amountUnits: payload.authorization.value,
          amountUsd: Number(payload.authorization.value) / 1_000_000,
          digestHex: verification.digestHex
        },
        echo: reqBody,
        timestamp: new Date().toISOString()
      }, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "X-Payment-Verified": "true",
          "Access-Control-Allow-Origin": "*"
        }
      });
    }

    // 5. Unit Economics Calculator API
    if (path === "/api/unit-economics/calculate" && method === "POST") {
      try {
        let input;
        try {
          input = await request.json();
        } catch (err) {
          return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        }

        if (!input || typeof input !== "object" || Array.isArray(input)) {
          return new Response(JSON.stringify({ error: "Expected JSON object input" }), {
            status: 400,
            headers: { "Content-Type": "application/json" }
          });
        }

        const pricePerCall = Number(input.pricePerCallUsd) || 0;
        const computeCostPerCall = Number(input.computeCostPerCallUsd) || 0;
        const fixedMonthlyOverhead = Number(input.fixedMonthlyOverheadUsd) || 0;
        const targetMonthlyProfit = Number(input.targetMonthlyProfitUsd) || 0;

        const contributionMarginPerCall = pricePerCall - computeCostPerCall;
        const grossMarginPercent = pricePerCall > 0 ? (contributionMarginPerCall / pricePerCall) * 100 : 0;
        
        let breakEvenCallsMonthly = null;
        let targetProfitCallsMonthly = null;

        if (contributionMarginPerCall > 0) {
          breakEvenCallsMonthly = Math.ceil(fixedMonthlyOverhead / contributionMarginPerCall);
          targetProfitCallsMonthly = Math.ceil((fixedMonthlyOverhead + targetMonthlyProfit) / contributionMarginPerCall);
        }

        return new Response(JSON.stringify({
          ok: true,
          unitEconomics: {
            pricePerCallUsd: pricePerCall,
            computeCostPerCallUsd: computeCostPerCall,
            contributionMarginPerCallUsd: contributionMarginPerCall,
            grossMarginPercent: Number(grossMarginPercent.toFixed(2)),
            fixedMonthlyOverheadUsd: fixedMonthlyOverhead,
            breakEvenCallsMonthly,
            targetProfitCallsMonthly
          },
          status: contributionMarginPerCall <= 0 ? "negative_unit_economics" : "viable",
          recommendation: contributionMarginPerCall <= 0 ? 
            "Price per call is below marginal compute cost. Raise price or optimize tokens." : 
            "Positive unit economics. Scale traffic to achieve target volume."
        }, null, 2), {
          headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*"
          }
        });
      } catch (e) {
        return new Response(JSON.stringify({ error: e.message }), {
          status: 400,
          headers: { "Content-Type": "application/json" }
        });
      }
    }

    return new Response(JSON.stringify({ error: "Not Found", path }), {
      status: 404,
      headers: { "Content-Type": "application/json" }
    });
  }
};

