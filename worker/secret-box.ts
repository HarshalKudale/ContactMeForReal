import type { Env } from "./env";
import { b64url, b64urlDecode, getInstanceSecret } from "./crypto";

/**
 * Encrypts small secrets (the connected Cloudflare token) before they go into D1.
 *
 * Key = PBKDF2(ADMIN_PASSWORD, salt = instance secret). The password lives only in the Worker's secrets and the
 * salt only in D1, so a copy of the database alone can't open the box. Changing the password makes stored
 * values unreadable on purpose; callers treat that as "not connected, reconnect".
 */
const enc = new TextEncoder();
const dec = new TextDecoder();
const PREFIX = "v1:";
/**
 * Deliberately modest. Measured on Workers: ~17 ms CPU per 100,000 iterations, against a 10 ms per-request limit on
 * the Free plan (a baseline request is ~2 ms). The key is derived once per isolate and cached. The main protection is
 * that the password lives in a Worker secret while the ciphertext lives in D1; the iterations only slow offline guessing.
 */
const ITERATIONS = 20_000;

let keyCache: { id: string; key: CryptoKey } | null = null;

async function deriveKey(env: Env): Promise<CryptoKey> {
  const password = env.ADMIN_PASSWORD ?? "";
  if (!password) throw new Error("ADMIN_PASSWORD is not set");
  const salt = await getInstanceSecret(env);
  const id = `${salt}\u0000${password}`;
  if (keyCache?.id === id) return keyCache.key;
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(`cmfr-secret-box:${salt}`), iterations: ITERATIONS },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  keyCache = { id, key };
  return key;
}

/** `context` (e.g. the settings key) is authenticated, so a value can't be swapped between rows. */
export async function seal(env: Env, plaintext: string, context: string): Promise<string> {
  const key = await deriveKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(context) }, key, enc.encode(plaintext)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv);
  out.set(ct, iv.length);
  return PREFIX + b64url(out);
}

/** Returns null when the value can't be opened (wrong password, tampered, unknown format). Never throws. */
export async function unseal(env: Env, sealed: string, context: string): Promise<string | null> {
  if (!sealed.startsWith(PREFIX)) return null;
  try {
    const raw = b64urlDecode(sealed.slice(PREFIX.length));
    if (raw.length < 13) return null;
    const key = await deriveKey(env);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12), additionalData: enc.encode(context) }, key, raw.slice(12));
    return dec.decode(pt);
  } catch {
    return null;
  }
}
