import { strict as assert } from "node:assert";
import { webcrypto } from "node:crypto";

if (!globalThis.crypto) {
  (globalThis as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
}

import {
  AsyncQueue,
  ByteStreamSource,
  decodeMessage,
  encodeControl,
  encodeData,
  sliceBytes,
} from "../lib/wire";
import { CHUNK_SIZE, WIRE_CHUNK_SIZE } from "../lib/config";

const ok = (name: string, fn: () => void) => {
  fn();
  console.log(`  ok - ${name}`);
};

const okAsync = async (name: string, fn: () => Promise<void>) => {
  await fn();
  console.log(`  ok - ${name}`);
};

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
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    parts.push(value);
  }
  return concatAll(parts);
};

const rnd = (n: number) => {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i += 65536) {
    globalThis.crypto.getRandomValues(b.subarray(i, Math.min(i + 65536, n)));
  }
  return b;
};

async function main() {
  console.log("wire test");

  ok("encodeData/decodeMessage round-trip", () => {
    const payload = rnd(12345);
    const frame = encodeData(payload);
    assert.equal(frame[0], 0x02);
    assert.equal(frame.length, 1 + payload.length);
    const msg = decodeMessage(frame);
    assert.equal(msg.type, "data");
    assert.equal((msg.data as Uint8Array).length, payload.length);
    for (let i = 0; i < payload.length; i++) {
      assert.equal(msg.data[i], payload[i]);
    }
  });

  ok("encodeControl/decodeMessage round-trip", () => {
    const msg = decodeMessage(encodeControl({ t: "hello", v: 1 }));
    assert.deepEqual(msg, { type: "control", data: { t: "hello", v: 1 } });
    const done = decodeMessage(encodeControl({ t: "done" }));
    assert.equal(done.type, "control");
    assert.equal((done.data as { t: string }).t, "done");
  });

  ok("decodeMessage rejects unknown type / empty frame", () => {
    assert.throws(() => decodeMessage(new Uint8Array(0)));
    assert.throws(() => decodeMessage(new Uint8Array([0x66, 0x01])));
  });

  ok("sliceBytes splits respecting boundaries", () => {
    const parts = sliceBytes(rnd(WIRE_CHUNK_SIZE * 3 + 7), WIRE_CHUNK_SIZE);
    assert.equal(parts.length, 4);
    assert.ok(parts.every((p) => p.length <= WIRE_CHUNK_SIZE));
    const total = parts.reduce((s, p) => s + p.length, 0);
    assert.equal(total, WIRE_CHUNK_SIZE * 3 + 7);
  });

  await okAsync("AsyncQueue FIFO + close signals null", async () => {
    const q = new AsyncQueue<number>();
    q.push(1);
    q.push(2);
    assert.equal(await q.pop(), 1);
    assert.equal(await q.pop(), 2);
    q.close();
    assert.equal(await q.pop(), null);
    assert.equal(await q.pop(), null);
  });

  await okAsync("AsyncQueue waiter wakes on push", async () => {
    const q = new AsyncQueue<string>();
    const p = q.pop();
    setTimeout(() => q.push("x"), 5);
    assert.equal(await p, "x");
  });

  await okAsync("ByteStreamSource reassembles ordered chunks", async () => {
    const src = new ByteStreamSource();
    const data = rnd(CHUNK_SIZE + 4096);
    const readerP = streamToBytes(src.stream);
    for (const part of sliceBytes(data, WIRE_CHUNK_SIZE)) {
      src.push(part);
    }
    src.close();
    const out = await readerP;
    assert.equal(out.length, data.length);
    for (let i = 0; i < data.length; i++) assert.equal(out[i], data[i]);
  });

  await okAsync("ByteStreamSource.fail ends the stream", async () => {
    const src = new ByteStreamSource();
    src.fail("sender closed");
    assert.equal(src.error, "sender closed");
    const bytes = await streamToBytes(src.stream);
    assert.equal(bytes.length, 0);
  });

  await okAsync("encrypt → wire framing → reassemble → decrypt", async () => {
    const { createEncryptStream, createDecryptStream, deriveContentKey, randomBytes } =
      await import("../lib/crypto/engine");
    const { CHUNK_SIZE } = await import("../lib/config");

    const urlKey = randomBytes(32);
    const size = CHUNK_SIZE + WIRE_CHUNK_SIZE * 3 + 123;
    const plain = rnd(size);
    const file = {
      name: "p2p.bin",
      type: "application/octet-stream",
      size: plain.length,
      stream: () =>
        new ReadableStream<Uint8Array>({
          start(c) {
            for (let i = 0; i < plain.length; i += 1024 * 1024) {
              c.enqueue(plain.subarray(i, i + 1024 * 1024));
            }
            c.close();
          },
        }),
    };

    // Sender side: encrypt (no sha), slice into wire datagrams.
    const job = createEncryptStream(file as unknown as File, urlKey, null, {
      computeSha: false,
    });
    const datagrams: Uint8Array[] = [];
    const reader = job.stream.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (const part of sliceBytes(value, WIRE_CHUNK_SIZE)) {
        datagrams.push(encodeData(part));
      }
    }

    // Receiver side: feed datagrams through a ByteStreamSource.
    const src = new ByteStreamSource();
    const key = await deriveContentKey(urlKey, null, null);
    const decryptP = createDecryptStream(src.stream, key).then(async (r) => {
      const out = await streamToBytes(r.stream);
      return { meta: r.meta, out };
    });
    for (const d of datagrams) {
      const msg = decodeMessage(d);
      src.push(msg.data as Uint8Array);
    }
    src.close();
    const { meta, out } = await decryptP;

    assert.equal(meta.name, "p2p.bin");
    assert.equal(out.length, size);
    for (let i = 0; i < size; i++) assert.equal(out[i], plain[i]);
  });

  console.log("all wire tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
