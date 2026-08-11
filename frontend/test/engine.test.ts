import { strict as assert } from "node:assert";
import { webcrypto } from "node:crypto";

if (!globalThis.crypto) {
  (globalThis as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
}

import {
  createDecryptStream,
  createEncryptStream,
  decryptBuffer,
  deriveContentKey,
  encryptBuffer,
  randomBytes,
} from "../lib/crypto/engine";
import { Sha256 } from "../lib/crypto/sha256";
import { bytesToBase64Url } from "../lib/crypto/encoding";
import { CHUNK_SIZE } from "../lib/config";

const ok = (name: string, fn: () => void) => {
  fn();
  console.log(`  ok - ${name}`);
};

const okAsync = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`  ok - ${name}`);
};

const textToBytes = (s: string) => new TextEncoder().encode(s);
const concatAll = (parts: Uint8Array[]) => {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

const streamToBytes = async (s: ReadableStream<Uint8Array>) => {
  const parts: Uint8Array[] = [];
  const reader = s.getReader();
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  return concatAll(parts);
};

const fakeFile = (bytes: Uint8Array, name: string, mime: string) => ({
  name,
  type: mime,
  size: bytes.length,
  stream: () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        const step = 1024 * 1024;
        for (let i = 0; i < bytes.length; i += step) {
          controller.enqueue(bytes.subarray(i, i + step));
        }
        controller.close();
      },
    }),
});

async function main() {
  console.log("engine test");

  ok("sha256('abc') vector", () => {
    const h = new Sha256().update(textToBytes("abc")).digestHex();
    assert.equal(
      h,
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    );
  });

  ok("sha256 multi-update equals single", () => {
    const data = textToBytes("The quick brown fox jumps over the lazy dog.");
    const one = new Sha256().update(data).digestHex();
    const many = new Sha256()
      .update(data.subarray(0, 10))
      .update(data.subarray(10, 20))
      .update(data.subarray(20))
      .digestHex();
    assert.equal(one, many);
    assert.equal(
      one,
      "ef537f25c895bfa782526529a9b63d97aa631564d5d789c2b765448c8635fb6c"
    );
  });

  await okAsync("buffer round-trip (no password)", async () => {
    const urlKey = randomBytes(32);
    const plain = textToBytes("hello null sender — dados sensíveis 12345");
    const { ciphertext } = await encryptBuffer(plain, urlKey, null, {
      name: "doc.txt",
      mime: "text/plain",
      size: plain.length,
    });
    const { blob, meta } = await decryptBuffer(ciphertext, urlKey, null);
    assert.equal(meta.name, "doc.txt");
    assert.equal(new Uint8Array(await blob.arrayBuffer()).length, plain.length);
    assert.equal(new TextDecoder().decode(await blob.arrayBuffer()), new TextDecoder().decode(plain));
  });

  await okAsync("buffer round-trip with password", async () => {
    const urlKey = randomBytes(32);
    const plain = textToBytes("segredo com senha");
    const { ciphertext, salt } = await encryptBuffer(plain, urlKey, "minha-senha", {
      name: "s.txt",
      mime: "text/plain",
      size: plain.length,
    });
    assert.ok(salt);
    const { meta } = await decryptBuffer(ciphertext, urlKey, "minha-senha");
    assert.equal(meta.name, "s.txt");

    let failed = false;
    try {
      await decryptBuffer(ciphertext, urlKey, "senha-errada");
    } catch {
      failed = true;
    }
    assert.ok(failed, "wrong password must fail GCM authentication");
  });

  await okAsync("streamed round-trip across multiple chunks", async () => {
    const urlKey = randomBytes(32);
    const size = CHUNK_SIZE * 2 + 5123;
    const plain = randomBytes(size);
    const file = fakeFile(plain, "big.bin", "application/octet-stream");

    const job = createEncryptStream(file as unknown as File, urlKey, null);
    const cipherBytes = await streamToBytes(job.stream);
    const clientSha = await job.sha256;

    const payload = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(cipherBytes);
        c.close();
      },
    });
    const key = await deriveContentKey(urlKey, null, null);
    const { meta, stream } = await createDecryptStream(payload, key);
    assert.equal(meta.name, "big.bin");
    const out = await streamToBytes(stream);
    assert.equal(out.length, size);
    for (let i = 0; i < size; i++) {
      assert.equal(out[i], plain[i]);
    }
    assert.equal(clientSha.length, 64);
  });

  await okAsync("streamed round-trip with password + tamper detection", async () => {
    const urlKey = randomBytes(32);
    const plain = textToBytes("arquivo protegido por senha via streaming");
    const file = fakeFile(plain, "pw.txt", "text/plain");

    const job = createEncryptStream(file as unknown as File, urlKey, "pw-123");
    const cipherBytes = await streamToBytes(job.stream);
    const salt = job.salt!;
    assert.equal(salt.length, 16);

    const payload = (data: Uint8Array) =>
      new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(data);
          c.close();
        },
      });

    const key = await deriveContentKey(urlKey, "pw-123", salt);
    const { meta, stream } = await createDecryptStream(payload(cipherBytes), key);
    assert.equal(meta.name, "pw.txt");
    assert.equal((await streamToBytes(stream)).length, plain.length);

    const tampered = cipherBytes.slice();
    tampered[tampered.length - 1] ^= 0xff;
    let failed = false;
    try {
      const key2 = await deriveContentKey(urlKey, "pw-123", salt);
      const r = await createDecryptStream(payload(tampered), key2);
      await streamToBytes(r.stream);
    } catch {
      failed = true;
    }
    assert.ok(failed, "tampered ciphertext must be rejected");
  });

  await okAsync("empty file round-trip", async () => {
    const urlKey = randomBytes(32);
    const file = fakeFile(new Uint8Array(0), "empty", "");
    const job = createEncryptStream(file as unknown as File, urlKey, null);
    const cipherBytes = await streamToBytes(job.stream);
    const payload = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(cipherBytes);
        c.close();
      },
    });
    const key = await deriveContentKey(urlKey, null, null);
    const { meta, stream } = await createDecryptStream(payload, key);
    assert.equal(meta.size, 0);
    assert.equal((await streamToBytes(stream)).length, 0);
  });

  await okAsync("base64url encode/decode round-trip", async () => {
    const { base64UrlToBytes } = await import("../lib/crypto/encoding");
    const b = randomBytes(37);
    const s = bytesToBase64Url(b);
    const dec = base64UrlToBytes(s);
    assert.equal(dec.length, b.length);
    for (let i = 0; i < b.length; i++) assert.equal(dec[i], b[i]);
  });

  console.log("all engine tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
