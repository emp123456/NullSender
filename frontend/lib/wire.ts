/**
 * NullSender wire protocol — frama mensagens trafegadas pelo DataChannel
 * WebRTC (PeerJS). Cada datagrama é:
 *
 *   [1 byte tipo][payload]
 *     tipo 0x01 = CONTROL (payload = JSON UTF-8)
 *     tipo 0x02 = DATA     (payload = bytes do ciphertext)
 *
 * O DataChannel é ordenado e confiável, então a concatenação dos payloads DATA
 * na ordem de chegada reproduz exatamente o stream de ciphertext NS02.
 */

export const WIRE_CONTROL = 0x01;
export const WIRE_DATA = 0x02;

export type WireControl =
  | { t: "hello"; v: number } // receiver -> sender
  | { t: "start" } // sender -> receiver
  | { t: "complete"; sha: string } // sender -> receiver (fim dos dados)
  | { t: "done" } // receiver -> sender (download concluído)
  | { t: "error"; msg: string }; // qualquer lado

export type DecodedMessage =
  | { type: "control"; data: WireControl }
  | { type: "data"; data: Uint8Array };

const enc = new TextEncoder();
const dec = new TextDecoder();

export function encodeControl(msg: WireControl): Uint8Array {
  const body = enc.encode(JSON.stringify(msg));
  const out = new Uint8Array(1 + body.length);
  out[0] = WIRE_CONTROL;
  out.set(body, 1);
  return out;
}

export function encodeData(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(1 + bytes.length);
  out[0] = WIRE_DATA;
  out.set(bytes, 1);
  return out;
}

export function decodeMessage(raw: Uint8Array): DecodedMessage {
  if (raw.byteLength < 1) {
    throw new Error("Datagrama vazio recebido pelo canal de dados.");
  }
  const type = raw[0];
  const body = raw.subarray(1);
  if (type === WIRE_DATA) {
    return { type: "data", data: body.slice() };
  }
  if (type === WIRE_CONTROL) {
    const parsed = JSON.parse(dec.decode(body)) as WireControl;
    if (!parsed || typeof parsed.t !== "string") {
      throw new Error("Mensagem de controle inválida.");
    }
    return { type: "control", data: parsed };
  }
  throw new Error(`Tipo de datagrama desconhecido (${type}).`);
}

/** Divide um Uint8Array em partes de, no máximo, `size` bytes. */
export function sliceBytes(bytes: Uint8Array, size: number): Uint8Array[] {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) {
    parts.push(bytes.subarray(i, Math.min(i + size, bytes.length)));
  }
  return parts;
}

/**
 * Fila assíncrona FIFO usada para religar as mensagens do DataChannel a um
 * ReadableStream. `pop()` resolve com `null` quando a fila é fechada.
 */
export class AsyncQueue<T> {
  private items: T[] = [];
  private waiters: Array<() => void> = [];
  private closed = false;

  push(item: T): void {
    this.items.push(item);
    this.waiters.shift()?.();
  }

  close(): void {
    this.closed = true;
    this.waiters.shift()?.();
  }

  async pop(): Promise<T | null> {
    while (this.items.length === 0) {
      if (this.closed) return null;
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    return this.items.shift() as T;
  }
}

/**
 * Converte bytes empurrados (chunks do DataChannel) em um ReadableStream.
 * `close()` encerra o stream normalmente; `fail()` encerra sinalizando erro.
 */
export class ByteStreamSource {
  private queue = new AsyncQueue<Uint8Array>();
  private errorMsg: string | null = null;

  push(chunk: Uint8Array): void {
    this.queue.push(chunk);
  }

  /** Encerra o stream (dados completos já entregues). */
  close(): void {
    this.queue.close();
  }

  /** Encerra o stream com erro. */
  fail(message: string): void {
    this.errorMsg = message;
    this.queue.close();
  }

  get error(): string | null {
    return this.errorMsg;
  }

  get stream(): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        const chunk = await this.queue.pop();
        if (chunk === null) {
          controller.close();
          return;
        }
        controller.enqueue(chunk);
      },
    });
  }
}
