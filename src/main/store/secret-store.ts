// Local-only secret storage for the private COMMS room passphrase.
// Uses Electron safeStorage (Windows DPAPI / OS keychain) so the passphrase
// survives portable exe restarts (where the localhost renderer port changes on
// every boot, wiping renderer localStorage) WITHOUT ever writing plaintext to
// settings.json or logging it. Atomic .tmp + renameSync with 0o600 permissions.

import { app, safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const FILE_NAME = 'comms-secret.bin';
const MAGIC_ENC = Buffer.from('NX7E');
const MAGIC_RAW = Buffer.from('NX7R');
const MAX_PASSPHRASE_CHARS = 1024;
const MAX_SECRET_FILE_BYTES = 8192;
const STRICT_B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function secretPath(): string {
  return join(app.getPath('userData'), FILE_NAME);
}

/** Read the locally stored private room passphrase, or '' if unset/corrupt. */
export function getChatPassphrase(): string {
  try {
    const file = secretPath();
    if (!existsSync(file)) return '';
    const st = statSync(file);
    if (!st.isFile() || st.size <= 4 || st.size > MAX_SECRET_FILE_BYTES) return '';
    const buf = readFileSync(file);
    const head = buf.subarray(0, 4);
    const body = buf.subarray(4);
    if (head.equals(MAGIC_ENC)) {
      if (!safeStorage.isEncryptionAvailable()) return '';
      return safeStorage.decryptString(body).trim().slice(0, MAX_PASSPHRASE_CHARS);
    }
    if (head.equals(MAGIC_RAW)) {
      const b64 = body.toString('ascii');
      if (b64.length === 0 || b64.length % 4 !== 0 || !STRICT_B64_RE.test(b64)) return '';
      const decoded = Buffer.from(b64, 'base64').toString('utf-8').trim();
      return decoded.slice(0, MAX_PASSPHRASE_CHARS);
    }
    return '';
  } catch {
    return '';
  }
}

/** Persist the private room passphrase locally (DPAPI-encrypted when available). */
export function setChatPassphrase(passphrase: string): boolean {
  if (typeof passphrase !== 'string') return false;
  const clean = passphrase.trim().slice(0, MAX_PASSPHRASE_CHARS);
  if (!clean) {
    return clearChatPassphrase();
  }
  try {
    const file = secretPath();
    mkdirSync(dirname(file), { recursive: true });
    let payload: Buffer;
    if (safeStorage.isEncryptionAvailable()) {
      const enc = safeStorage.encryptString(clean);
      payload = Buffer.concat([MAGIC_ENC, enc]);
    } else {
      // Refuse silent plaintext fallback on desktop OS where encryption is unavailable.
      console.warn('[secret-store] OS safeStorage encryption unavailable; passphrase kept in session only');
      return false;
    }
    const tmp = `${file}.tmp`;
    try {
      writeFileSync(tmp, payload, { mode: 0o600 });
      renameSync(tmp, file);
    } catch (err) {
      try {
        if (existsSync(tmp)) rmSync(tmp, { force: true });
      } catch {
        /* ignore cleanup failure */
      }
      throw err;
    }
    return true;
  } catch {
    return false;
  }
}

/** Delete the locally stored private room passphrase. */
export function clearChatPassphrase(): boolean {
  try {
    const file = secretPath();
    if (existsSync(file)) rmSync(file, { force: true });
    return true;
  } catch {
    return false;
  }
}
