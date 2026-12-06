import { decodeBase64, encodeBase64 } from '../base64';

const PBKDF2_ITERATIONS = 600_000;
const CHECK_TEXT = 'tap-translate-sync';
const encoder = new TextEncoder();

/** Derived once per device from the passphrase; storing it avoids re-prompting on every browser start. */
export interface SyncKey { salt: string; raw: string }
export interface SealedValue { iv: string; ct: string }

export function newSalt(): string {
  return encodeBase64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function deriveSyncKey(passphrase: string, salt: string): Promise<SyncKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt: decodeBase64(salt) }, material, 256);
  return { salt, raw: encodeBase64(new Uint8Array(bits)) };
}

function aesKey(key: SyncKey): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', decodeBase64(key.raw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** The item name is authenticated, so a ciphertext cannot be moved to another item. */
export async function seal(key: SyncKey, name: string, value: unknown): Promise<SealedValue> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(name) },
    await aesKey(key), encoder.encode(JSON.stringify(value)));
  return { iv: encodeBase64(iv), ct: encodeBase64(new Uint8Array(ct)) };
}

/** Rejects when the key or the item name does not match the ciphertext. */
export async function open(key: SyncKey, name: string, sealed: SealedValue): Promise<unknown> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: decodeBase64(sealed.iv), additionalData: encoder.encode(name) },
    await aesKey(key), decodeBase64(sealed.ct));
  return JSON.parse(new TextDecoder().decode(plain));
}

export function sealCheck(key: SyncKey, name: string): Promise<SealedValue> {
  return seal(key, name, CHECK_TEXT);
}

export async function keyMatches(key: SyncKey, name: string, check: SealedValue): Promise<boolean> {
  try { return (await open(key, name, check)) === CHECK_TEXT; } catch { return false; }
}
