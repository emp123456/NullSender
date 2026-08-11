import type { FileMeta } from "@/lib/types";

export const MAGIC = [0x4e, 0x53, 0x30, 0x32] as const; // "NS02"
export const IV_LENGTH = 12;
export const SALT_LENGTH = 16;
export const TAG_LENGTH = 16;
export const HEADER_BASE = 45; // magic + flags + iv + salt(16) + size + metaLen
export const HEADER_NO_SALT = 29; // without salt

export const FLAG_HAS_PASSWORD = 1 << 0;

export type Header = {
  hasPassword: boolean;
  iv: Uint8Array;
  salt: Uint8Array | null;
  originalFileSize: number;
  metadataLength: number;
};

export function buildHeader(
  hasPassword: boolean,
  iv: Uint8Array,
  salt: Uint8Array | null,
  originalFileSize: number,
  metadataLength: number
): Uint8Array {
  const buf = new Uint8Array(hasPassword ? HEADER_BASE : HEADER_NO_SALT);
  buf.set(MAGIC, 0);
  buf[4] = hasPassword ? FLAG_HAS_PASSWORD : 0;
  buf.set(iv, 5);
  let off = 5 + IV_LENGTH;
  if (hasPassword && salt) {
    buf.set(salt, off);
    off += SALT_LENGTH;
  }
  writeU64BE(buf, off, originalFileSize);
  off += 8;
  writeU32BE(buf, off, metadataLength);
  return buf;
}

export function parseHeader(bytes: Uint8Array): Header {
  if (bytes.length < HEADER_NO_SALT) {
    throw new Error("Cabeçalho cifrado inválido (muito curto).");
  }
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[i] !== MAGIC[i]) {
      throw new Error(
        "Formato não reconhecido. O arquivo pode estar corrompido ou não é um payload NullSender."
      );
    }
  }
  const flags = bytes[4];
  const hasPassword = (flags & FLAG_HAS_PASSWORD) !== 0;
  const iv = bytes.slice(5, 5 + IV_LENGTH);
  let off = 5 + IV_LENGTH;
  let salt: Uint8Array | null = null;
  if (hasPassword) {
    if (bytes.length < HEADER_BASE) {
      throw new Error("Cabeçalho cifrado incompleto (salt ausente).");
    }
    salt = bytes.slice(off, off + SALT_LENGTH);
    off += SALT_LENGTH;
  }
  const originalFileSize = readU64BE(bytes, off);
  off += 8;
  const metadataLength = readU32BE(bytes, off);
  return { hasPassword, iv, salt, originalFileSize, metadataLength };
}

export function metadataToBytes(meta: FileMeta): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({ n: meta.name, m: meta.mime, s: meta.size })
  );
}

export function bytesToMetadata(bytes: Uint8Array): FileMeta {
  const raw = JSON.parse(new TextDecoder().decode(bytes)) as {
    n: string;
    m: string;
    s: number;
  };
  if (typeof raw.n !== "string" || typeof raw.m !== "string" || !Number.isFinite(raw.s)) {
    throw new Error("Metadados cifrados corrompidos.");
  }
  return { name: raw.n, mime: raw.m, size: raw.s };
}

export function writeU32BE(buf: Uint8Array, off: number, v: number): void {
  buf[off] = (v >>> 24) & 0xff;
  buf[off + 1] = (v >>> 16) & 0xff;
  buf[off + 2] = (v >>> 8) & 0xff;
  buf[off + 3] = v & 0xff;
}

export function readU32BE(buf: Uint8Array, off: number): number {
  return (
    ((buf[off] << 24) |
      (buf[off + 1] << 16) |
      (buf[off + 2] << 8) |
      buf[off + 3]) >>>
    0
  );
}

export function writeU64BE(buf: Uint8Array, off: number, v: number): void {
  const hi = Math.floor(v / 0x100000000);
  const lo = v >>> 0;
  writeU32BE(buf, off, hi);
  writeU32BE(buf, off + 4, lo);
}

export function readU64BE(buf: Uint8Array, off: number): number {
  const hi = readU32BE(buf, off);
  const lo = readU32BE(buf, off + 4);
  return hi * 0x100000000 + lo;
}

export function buildNonce(iv: Uint8Array, counter: number): Uint8Array {
  const nonce = new Uint8Array(iv);
  nonce[0] = (counter >>> 24) & 0xff;
  nonce[1] = (counter >>> 16) & 0xff;
  nonce[2] = (counter >>> 8) & 0xff;
  nonce[3] = counter & 0xff;
  return nonce;
}

export function chunkAad(counter: number): Uint8Array {
  return new Uint8Array([0x4e, 0x53, (counter >>> 24) & 0xff, (counter >>> 16) & 0xff, (counter >>> 8) & 0xff, counter & 0xff]);
}
