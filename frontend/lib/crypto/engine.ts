import { CHUNK_SIZE, PASSWORD_ITERATIONS } from "@/lib/config";
import type { DecryptResult, FileMeta } from "@/lib/types";
import {
  FLAG_HAS_PASSWORD,
  HEADER_BASE,
  HEADER_NO_SALT,
  SALT_LENGTH,
  TAG_LENGTH,
  buildHeader,
  buildNonce,
  bytesToMetadata,
  chunkAad,
  metadataToBytes,
  parseHeader,
  readU32BE,
  readU64BE,
  type Header,
} from "@/lib/crypto/format";
import { base64UrlToBytes, bytesToBase64Url } from "@/lib/crypto/encoding";
import { Sha256 } from "@/lib/crypto/sha256";

const AES_PARAMS: AesGcmParams = { name: "AES-GCM", iv: new Uint8Array(12) };
const AES_KEY_PARAMS: AesKeyGenParams = { name: "AES-GCM", length: 256 };
const PBKDF2_SHA256 = "PBKDF2";

const subtle = () => globalThis.crypto.subtle;

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  const MAX = 65536;
  for (let i = 0; i < n; i += MAX) {
    globalThis.crypto.getRandomValues(b.subarray(i, Math.min(i + MAX, n)));
  }
  return b;
}

/** Generates a 32-byte random key encoded as base64url for the URL fragment. */
export function generateKey(): string {
  return bytesToBase64Url(randomBytes(32));
}

export function randomSalt(): Uint8Array {
  return randomBytes(SALT_LENGTH);
}

async function importAesKey(raw: Uint8Array): Promise<CryptoKey> {
  return subtle().importKey("raw", raw, AES_KEY_PARAMS, false, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * Combines the URL-fragment key with an optional password-derived key.
 * contentKey = urlKey XOR PBKDF2(password, salt, 150k, SHA-256).
 * Both fragments are required to decrypt; the server never sees either.
 */
export async function deriveContentKey(
  urlKeyRaw: Uint8Array,
  password: string | null,
  salt: Uint8Array | null
): Promise<CryptoKey> {
  let combined = urlKeyRaw;
  if (password && salt) {
    const material = await subtle().importKey(
      "raw",
      new TextEncoder().encode(password),
      PBKDF2_SHA256,
      false,
      ["deriveBits"]
    );
    const pwdBits = await subtle().deriveBits(
      {
        name: PBKDF2_SHA256,
        salt: salt as BufferSource,
        iterations: PASSWORD_ITERATIONS,
        hash: "SHA-256",
      },
      material,
      256
    );
    const pwdKey = new Uint8Array(pwdBits);
    combined = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      combined[i] = urlKeyRaw[i] ^ pwdKey[i];
    }
  }
  return importAesKey(combined);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await subtle().digest("SHA-256", bytes as BufferSource);
  const arr = new Uint8Array(digest);
  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n;
  let i = -1;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export type EncryptJob = {
  stream: ReadableStream<Uint8Array>;
  iv: Uint8Array;
  salt: Uint8Array | null;
  sha256: Promise<string>;
};

/**
 * Creates a ReadableStream that emits the NullSender payload:
 * header + encrypted metadata chunk + encrypted data chunks (5 MB each).
 * Pipe file.stream() into it — never holding the whole file in memory.
 * With `computeSha: false` the SHA-256 fingerprint is skipped (cheaper for
 * very large files over WebRTC, where AES-GCM already authenticates each chunk).
 */
export function createEncryptStream(
  file: File,
  urlKeyRaw: Uint8Array,
  password: string | null,
  options?: { computeSha?: boolean }
): EncryptJob {
  const computeSha = options?.computeSha !== false;
  const iv = randomBytes(12);
  const salt = password ? randomSalt() : null;
  const metaBytes = metadataToBytes({
    name: file.name,
    mime: file.type,
    size: file.size,
  });
  const keyP = deriveContentKey(urlKeyRaw, password, salt);

  const header = buildHeader(
    !!password,
    iv,
    salt,
    file.size,
    metaBytes.length
  );

  let counter = 1; // 1 = metadata chunk, 2.. = data chunks
  let rest = new Uint8Array(0);

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    async start(controller) {
      const key = await keyP;
      controller.enqueue(header);
      const encMeta = await subtle().encrypt(
        {
          name: "AES-GCM",
          iv: buildNonce(iv, counter++) as BufferSource,
          additionalData: chunkAad(1) as BufferSource,
        },
        key,
        metaBytes as BufferSource
      );
      controller.enqueue(new Uint8Array(encMeta));
    },
    async transform(chunk, controller) {
      const key = await keyP;
      const data = chunk;
      rest = concat(rest, data);
      while (rest.length >= CHUNK_SIZE) {
        const piece = rest.subarray(0, CHUNK_SIZE);
        rest = rest.subarray(CHUNK_SIZE);
        const enc = await subtle().encrypt(
          {
            name: "AES-GCM",
            iv: buildNonce(iv, counter) as BufferSource,
            additionalData: chunkAad(counter),
          },
          key,
          piece as BufferSource
        );
        counter++;
        controller.enqueue(new Uint8Array(enc));
      }
    },
    async flush(controller) {
      const key = await keyP;
      if (rest.length > 0) {
        const enc = await subtle().encrypt(
          {
            name: "AES-GCM",
            iv: buildNonce(iv, counter) as BufferSource,
            additionalData: chunkAad(counter),
          },
          key,
          rest as BufferSource
        );
        controller.enqueue(new Uint8Array(enc));
      }
    },
  });

  const hasher = new Sha256();
  let resolveSha!: (v: string) => void;
  const sha256 = new Promise<string>((r) => (resolveSha = r));
  const hashStream = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      hasher.update(chunk);
      controller.enqueue(chunk);
    },
    flush() {
      resolveSha(hasher.digestHex());
    },
  });

  if (!computeSha) {
    resolveSha("");
  }

  const source = file.stream().pipeThrough(transform);
  return {
    stream: computeSha ? source.pipeThrough(hashStream) : source,
    iv,
    salt,
    sha256,
  };
}

class StreamReader {
  private pending = new Uint8Array(0);
  private done = false;

  constructor(private reader: ReadableStreamDefaultReader<Uint8Array>) {}

  async read(n: number): Promise<Uint8Array> {
    while (this.pending.length < n && !this.done) {
      const { value, done } = await this.reader.read();
      if (done) {
        this.done = true;
        break;
      }
      this.pending = concat(this.pending, value);
    }
    if (this.pending.length < n) {
      throw new Error("Payload cifrado incompleto (EOF inesperado).");
    }
    const out = this.pending.subarray(0, n);
    this.pending = this.pending.subarray(n);
    return out.slice();
  }

  async readHeader(): Promise<Header> {
    const head = await this.read(17); // magic(4) + flags(1) + iv(12)
    const hasPassword = (head[4] & FLAG_HAS_PASSWORD) !== 0;
    let salt: Uint8Array | null = null;
    if (hasPassword) {
      salt = await this.read(SALT_LENGTH);
    }
    const tail = await this.read(12); // originalFileSize(8) + metadataLength(4)
    return {
      hasPassword,
      iv: head.subarray(5),
      salt,
      originalFileSize: readU64BE(tail, 0),
      metadataLength: readU32BE(tail, 8),
    };
  }
}

/**
 * Reads a NullSender ciphertext stream and returns:
 *  - meta: the decrypted file metadata (already authenticates the metadata
 *    chunk, so a wrong password fails here, before any data is read)
 *  - stream: the decrypted file-data chunk stream (pulled lazily, so it can be
 *    piped straight to a save picker without buffering the whole file)
 */
export async function createDecryptStream(
  cipherStream: ReadableStream<Uint8Array>,
  key: CryptoKey
): Promise<{ meta: FileMeta; stream: ReadableStream<Uint8Array> }> {
  const reader = new StreamReader(
    cipherStream.getReader() as ReadableStreamDefaultReader<Uint8Array>
  );

  const header = await reader.readHeader();

  const encMeta = await reader.read(header.metadataLength + TAG_LENGTH);
  const metaPlain = new Uint8Array(
    await subtle().decrypt(
      {
        name: "AES-GCM",
        iv: buildNonce(header.iv, 1) as BufferSource,
        additionalData: chunkAad(1) as BufferSource,
      },
      key,
      encMeta as BufferSource
    )
  );
  const meta = bytesToMetadata(metaPlain);

  let consumed = 0;

  const dataStream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (consumed >= header.originalFileSize) {
        controller.close();
        return;
      }
      const plainLen = Math.min(CHUNK_SIZE, header.originalFileSize - consumed);
      const need = plainLen + TAG_LENGTH;
      const piece = await reader.read(need);
      const counter = Math.floor(consumed / CHUNK_SIZE) + 2;
      const dec = await subtle().decrypt(
        {
          name: "AES-GCM",
          iv: buildNonce(header.iv, counter) as BufferSource,
          additionalData: chunkAad(counter),
        },
        key,
        piece as BufferSource
      );
      consumed += plainLen;
      controller.enqueue(new Uint8Array(dec));
    },
  });

  return { meta, stream: dataStream };
}

/**
 * Exact length in bytes of the NS02 ciphertext produced for a given file —
 * used to show accurate progress on the sender side.
 */
export function expectedCipherLength(
  fileSize: number,
  metadataLength: number,
  hasPassword: boolean
): number {
  const headerLen = hasPassword ? HEADER_BASE : HEADER_NO_SALT;
  const chunkCount = fileSize === 0 ? 0 : Math.ceil(fileSize / CHUNK_SIZE);
  return (
    headerLen + metadataLength + TAG_LENGTH + fileSize + chunkCount * TAG_LENGTH
  );
}

export function metadataBytesLength(
  name: string,
  mime: string,
  size: number
): number {
  return metadataToBytes({ name, mime, size }).length;
}

export function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export function concatMany(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** In-memory variant for small payloads (tests, previews). */
export async function encryptBuffer(
  data: Uint8Array,
  urlKeyRaw: Uint8Array,
  password: string | null,
  meta: FileMeta
): Promise<{ ciphertext: Uint8Array; salt: Uint8Array | null; iv: Uint8Array }> {
  const iv = randomBytes(12);
  const salt = password ? randomSalt() : null;
  const key = await deriveContentKey(urlKeyRaw, password, salt);
  const metaBytes = metadataToBytes(meta);
  const encMeta = await subtle().encrypt(
    {
      name: "AES-GCM",
      iv: buildNonce(iv, 1) as BufferSource,
      additionalData: chunkAad(1) as BufferSource,
    },
    key,
    metaBytes as BufferSource
  );
  const encData = await subtle().encrypt(
    {
      name: "AES-GCM",
      iv: buildNonce(iv, 2) as BufferSource,
      additionalData: chunkAad(2) as BufferSource,
    },
    key,
    data as BufferSource
  );
  const header = buildHeader(
    !!password,
    iv,
    salt,
    data.length,
    metaBytes.length
  );
  return {
    ciphertext: concatMany([
      header,
      new Uint8Array(encMeta),
      new Uint8Array(encData),
    ]),
    salt,
    iv,
  };
}

export async function decryptBuffer(
  ciphertext: Uint8Array,
  urlKeyRaw: Uint8Array,
  password: string | null
): Promise<DecryptResult> {
  const header = parseHeader(ciphertext.subarray(0, 45));
  const headerLen = header.hasPassword ? 45 : 29;
  const key = await deriveContentKey(urlKeyRaw, password, header.salt);
  const encMetaLen = header.metadataLength + TAG_LENGTH;
  const encMeta = ciphertext.subarray(headerLen, headerLen + encMetaLen);
  const metaPlain = await subtle().decrypt(
    {
      name: "AES-GCM",
      iv: buildNonce(header.iv, 1) as BufferSource,
      additionalData: chunkAad(1),
    },
    key,
    encMeta as BufferSource
  );
  const meta = bytesToMetadata(new Uint8Array(metaPlain));
  const encData = ciphertext.subarray(headerLen + encMetaLen);
  const plain = await subtle().decrypt(
    { ...AES_PARAMS, iv: buildNonce(header.iv, 2) as BufferSource, additionalData: chunkAad(2) },
    key,
    encData as BufferSource
  );
  return {
    blob: new Blob([plain], { type: meta.mime }),
    meta,
  };
}
