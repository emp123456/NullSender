import type { DataConnection, Peer as PeerType } from "peerjs";
import {
  ICE_SERVERS,
  PEER_HOST,
  PEER_PATH,
  PEER_PORT,
  PEER_SECURE,
  WIRE_CHUNK_SIZE,
} from "@/lib/config";
import { base64UrlToBytes } from "@/lib/crypto/encoding";
import {
  createEncryptStream,
  expectedCipherLength,
  metadataBytesLength,
} from "@/lib/crypto/engine";
import { buildShareUrl, generatePeerId } from "@/lib/link";
import type { FileMeta } from "@/lib/types";
import {
  ByteStreamSource,
  decodeMessage,
  encodeControl,
  encodeData,
  sliceBytes,
  type WireControl,
} from "@/lib/wire";

const SEND_HIGH_WATER = 4 * 1024 * 1024; // bytes
const SEND_LOW_WATER = 1024 * 1024; // bytes

async function loadPeerjs(): Promise<typeof import("peerjs")> {
  return import("peerjs");
}

function dataChannelOf(conn: DataConnection): RTCDataChannel {
  return (conn as unknown as { dataChannel: RTCDataChannel }).dataChannel;
}

/** Sends bytes straight to the RTCDataChannel with explicit backpressure. */
async function sendRaw(conn: DataConnection, part: Uint8Array): Promise<void> {
  const dc = dataChannelOf(conn);
  if (!dc || dc.readyState !== "open") {
    throw new Error("Canal de dados fechado durante o envio.");
  }
  while (dc.bufferedAmount > SEND_HIGH_WATER) {
    await new Promise<void>((resolve) => {
      dc.addEventListener("bufferedamountlow", () => resolve(), { once: true });
    });
  }
  dc.send(part);
}

// ---------------------------------------------------------------------------
// Sender session
// ---------------------------------------------------------------------------

export type SenderStatus =
  | { kind: "linking" }
  | { kind: "waiting"; link: string; expiresAt: number | null }
  | { kind: "connected" }
  | { kind: "transferring"; sent: number; expected: number }
  | { kind: "done"; downloads: number; final: boolean }
  | { kind: "ended"; reason: "expired" | "cancelled" }
  | { kind: "error"; message: string };

export type SenderOptions = {
  file: File;
  key: string; // base64url
  salt: string | null;
  password: string | null;
  expirySeconds: number | null;
  maxDownloads: number;
  burnAfterRead: boolean;
  onStatus: (status: SenderStatus) => void;
};

type ConnState = {
  doneResolvers: Array<(outcome: "done" | "closed") => void>;
  transferActive: boolean;
};

export class SenderSession {
  private peer: PeerType | null = null;
  private activeConn: DataConnection | null = null;
  private pending: DataConnection[] = [];
  private connStates = new WeakMap<DataConnection, ConnState>();
  private completed = 0;
  private transferring = false;
  private destroyed = false;
  private expired = false;
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private expiresAt: number | null = null;
  private peerId = "";
  private link = "";

  constructor(private opts: SenderOptions) {
    void this.createPeer(generatePeerId());
  }

  get peerIdentifier(): string {
    return this.peerId;
  }

  get expiryTime(): number | null {
    return this.expiresAt;
  }

  private setStatus(status: SenderStatus): void {
    if (this.destroyed) return;
    this.opts.onStatus(status);
  }

  private stateOf(conn: DataConnection): ConnState {
    let s = this.connStates.get(conn);
    if (!s) {
      s = { doneResolvers: [], transferActive: false };
      this.connStates.set(conn, s);
    }
    return s;
  }

  private async createPeer(id: string): Promise<void> {
    if (this.destroyed) return;
    const { Peer } = await loadPeerjs();
    const peer = new Peer(id, {
      host: PEER_HOST,
      port: PEER_PORT,
      path: PEER_PATH,
      secure: PEER_SECURE,
      debug: 0,
      config: { iceServers: ICE_SERVERS },
    });
    this.peer = peer;

    peer.on("open", () => {
      if (this.destroyed) return;
      this.peerId = peer.id;
      this.link = buildShareUrl({
        id: peer.id,
        key: this.opts.key,
        salt: this.opts.salt,
        burn: this.opts.burnAfterRead,
      });
      this.startExpiry();
      this.setStatus({ kind: "waiting", link: this.link, expiresAt: this.expiresAt });
    });

    peer.on("error", (err) => {
      if (this.destroyed) return;
      const type = (err as { type?: string }).type;
      if (type === "unavailable-id") {
        try {
          peer.destroy();
        } catch {
          /* ignore */
        }
        void this.createPeer(generatePeerId());
        return;
      }
      this.setStatus({
        kind: "error",
        message: "Não foi possível conectar ao servidor de sinalização. Verifique se ele está no ar.",
      });
    });

    peer.on("connection", (conn) => this.handleConnection(conn));
  }

  private startExpiry(): void {
    if (!this.opts.expirySeconds) return;
    this.expiresAt = Date.now() + this.opts.expirySeconds * 1000;
    this.expiryTimer = setTimeout(() => this.handleExpiry(), this.opts.expirySeconds * 1000);
  }

  private handleExpiry(): void {
    this.expired = true;
    if (!this.transferring) {
      this.close("expired");
    }
  }

  private handleConnection(conn: DataConnection): void {
    if (this.destroyed) {
      try {
        conn.close();
      } catch {
        /* ignore */
      }
      return;
    }
    const state = this.stateOf(conn);
    conn.on("open", () => {
      const dc = dataChannelOf(conn);
      if (dc) dc.bufferedAmountLowThreshold = SEND_LOW_WATER;
    });
    conn.on("data", (raw) => this.onData(conn, raw));
    conn.on("close", () => this.onConnClosed(conn));
    conn.on("error", () => this.onConnClosed(conn));
    state.transferActive = false;
  }

  private onData(conn: DataConnection, raw: unknown): void {
    let msg;
    try {
      msg = decodeMessage(new Uint8Array(raw as ArrayBuffer));
    } catch {
      return;
    }
    if (msg.type !== "control") return;
    const c = msg.data;
    if (c.t === "hello") void this.startTransfer(conn);
    else if (c.t === "done") this.resolveDone(conn, "done");
    else if (c.t === "error") {
      // Receiver cancelled; the ensuing close() aborts the transfer.
    }
  }

  private resolveDone(conn: DataConnection, outcome: "done" | "closed"): void {
    const state = this.stateOf(conn);
    const resolvers = state.doneResolvers;
    state.doneResolvers = [];
    for (const r of resolvers) r(outcome);
  }

  private onConnClosed(conn: DataConnection): void {
    this.resolveDone(conn, "closed");
    if (this.activeConn === conn) {
      this.activeConn = null;
    }
  }

  private waitDone(conn: DataConnection): Promise<"done" | "closed"> {
    return new Promise((resolve) => {
      const state = this.stateOf(conn);
      const timer = setTimeout(() => {
        state.doneResolvers = state.doneResolvers.filter((r) => r !== doneFn);
        resolve("done");
      }, 15_000);
      const doneFn = (outcome: "done" | "closed") => {
        clearTimeout(timer);
        resolve(outcome);
      };
      state.doneResolvers.push(doneFn);
    });
  }

  private sendControl(conn: DataConnection, msg: WireControl): void {
    try {
      conn.send(encodeControl(msg));
    } catch {
      /* channel may be closing */
    }
  }

  private async startTransfer(conn: DataConnection): Promise<void> {
    if (this.destroyed) return;
    if (conn.open === false) return;
    const state = this.stateOf(conn);
    if (this.transferring) {
      this.pending.push(conn);
      return;
    }
    if (this.completed >= this.opts.maxDownloads) {
      try {
        conn.close();
      } catch {
        /* ignore */
      }
      return;
    }

    this.transferring = true;
    state.transferActive = true;
    this.activeConn = conn;
    this.setStatus({ kind: "connected" });

    try {
      const job = createEncryptStream(
        this.opts.file,
        base64UrlToBytes(this.opts.key),
        this.opts.password,
        { computeSha: false }
      );
      const expected = expectedCipherLength(
        this.opts.file.size,
        metadataBytesLength(this.opts.file.name, this.opts.file.type, this.opts.file.size),
        !!this.opts.password
      );

      this.sendControl(conn, { t: "start" });

      const reader = job.stream.getReader();
      let sent = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        for (const part of sliceBytes(value, WIRE_CHUNK_SIZE)) {
          await sendRaw(conn, encodeData(part));
          sent += part.byteLength;
          this.setStatus({ kind: "transferring", sent, expected });
        }
      }

      const sha = await job.sha256;
      this.sendControl(conn, { t: "complete", sha });
      const outcome = await this.waitDone(conn);
      this.finishTransfer(conn, outcome === "done");
    } catch (err) {
      this.sendControl(conn, { t: "error", msg: "Falha ao enviar os dados." });
      this.finishTransfer(conn, false);
    }
  }

  private finishTransfer(conn: DataConnection, success: boolean): void {
    const state = this.stateOf(conn);
    state.transferActive = false;
    this.transferring = false;
    if (this.activeConn === conn) this.activeConn = null;
    try {
      conn.close();
    } catch {
      /* ignore */
    }
    if (success) this.completed++;

    if (this.destroyed) return;

    const overLimit = this.completed >= this.opts.maxDownloads;
    if (success) {
      this.setStatus({ kind: "done", downloads: this.completed, final: this.expired || overLimit });
    }

    if (this.expired || overLimit || (this.opts.burnAfterRead && success)) {
      if (this.expired && this.completed === 0) {
        this.close("expired");
      } else {
        this.teardown();
      }
      return;
    }

    const next = this.pending.shift();
    if (next) void this.startTransfer(next);
  }

  close(reason?: "expired" | "cancelled"): void {
    if (this.destroyed) return;
    if (reason === "expired") {
      this.destroyed = true;
      this.opts.onStatus({ kind: "ended", reason: "expired" });
      this.teardown();
      return;
    }
    this.destroyed = true;
    this.teardown();
  }

  private teardown(): void {
    if (this.expiryTimer) clearTimeout(this.expiryTimer);
    for (const p of this.pending) {
      try {
        p.close();
      } catch {
        /* ignore */
      }
    }
    try {
      this.activeConn?.close();
    } catch {
      /* ignore */
    }
    try {
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Receiver session
// ---------------------------------------------------------------------------

export type ReceiverStatus =
  | { kind: "connecting" }
  | { kind: "connected" }
  | { kind: "downloading" }
  | { kind: "error"; message: string };

export type ReceiverOptions = {
  hostId: string;
  key: string; // base64url
  salt: string | null;
  onStatus: (status: ReceiverStatus) => void;
};

export class ReceiverSession {
  private peer: PeerType | null = null;
  private conn: DataConnection | null = null;
  private source = new ByteStreamSource();
  private started = false;
  private transferBegan = false;
  private completeReceived = false;
  private errorMsg: string | null = null;

  constructor(private opts: ReceiverOptions) {}

  get ciphertext(): ReadableStream<Uint8Array> {
    return this.source.stream;
  }

  /** Friendly error if the sender aborted the transfer. */
  get sourceError(): string | null {
    return this.source.error ?? this.errorMsg;
  }

  /** Establishes the WebRTC channel (no data flows until begin()). */
  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    const { Peer } = await loadPeerjs();
    this.opts.onStatus({ kind: "connecting" });

    const peer = new Peer(generatePeerId(), {
      host: PEER_HOST,
      port: PEER_PORT,
      path: PEER_PATH,
      secure: PEER_SECURE,
      debug: 0,
      config: { iceServers: ICE_SERVERS },
    });
    this.peer = peer;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (message: string) => {
        if (settled) return;
        settled = true;
        this.errorMsg = message;
        this.opts.onStatus({ kind: "error", message });
        reject(new Error(message));
      };

      const timeout = setTimeout(
        () => fail("Tempo esgotado ao conectar com o remetente."),
        30_000
      );

      peer.on("open", () => {
        const conn = peer.connect(this.opts.hostId, {
          reliable: true,
          serialization: "none",
        });
        this.conn = conn;
        this.attachData(conn);
        conn.on("open", () => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          this.opts.onStatus({ kind: "connected" });
          resolve();
        });
        conn.on("close", () => {
          if (!settled) {
            clearTimeout(timeout);
            fail("O remetente fechou a conexão.");
          }
        });
        conn.on("error", () => {
          if (!settled) {
            clearTimeout(timeout);
            fail("Falha de conexão com o remetente.");
          }
        });
      });

      peer.on("error", (err) => {
        if (settled) return;
        clearTimeout(timeout);
        const type = (err as { type?: string }).type;
        if (type === "peer-unavailable") {
          fail(
            "O remetente não está mais online. O link pode ter expirado ou a sessão foi encerrada."
          );
        } else {
          fail("Não foi possível conectar ao servidor de sinalização.");
        }
      });
    });
  }

  /** Envia "hello" — o remetente começa a transmitir o ciphertext. */
  begin(): void {
    const conn = this.conn;
    if (!conn || conn.open === false) {
      throw new Error("A conexão com o remetente não está ativa.");
    }
    this.transferBegan = true;
    this.opts.onStatus({ kind: "downloading" });
    this.sendControl({ t: "hello", v: 1 });
  }

  /** Avisa o remetente que o download foi concluído com sucesso. */
  sendDone(): void {
    this.sendControl({ t: "done" });
  }

  close(): void {
    try {
      this.conn?.close();
    } catch {
      /* ignore */
    }
    try {
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
  }

  private attachData(conn: DataConnection): void {
    conn.on("data", (raw) => {
      let msg;
      try {
        msg = decodeMessage(new Uint8Array(raw as ArrayBuffer));
      } catch {
        return;
      }
      if (msg.type === "data") {
        this.source.push(msg.data);
        return;
      }
      const c = msg.data;
      if (c.t === "complete") {
        this.completeReceived = true;
        this.source.close();
      } else if (c.t === "error") {
        this.errorMsg = c.msg;
        this.source.fail(c.msg);
      }
    });
    conn.on("close", () => {
      if (this.transferBegan && !this.completeReceived) {
        this.source.fail("O remetente encerrou a transferência antes da conclusão.");
      }
    });
    conn.on("error", () => {
      if (this.transferBegan && !this.completeReceived) {
        this.source.fail("Falha no canal de dados durante a transferência.");
      }
    });
  }

  private sendControl(msg: WireControl): void {
    try {
      this.conn?.send(encodeControl(msg));
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Saving the decrypted stream
// ---------------------------------------------------------------------------

export class DownloadCancelledError extends Error {
  constructor() {
    super("Download cancelado pelo usuário.");
    this.name = "DownloadCancelledError";
  }
}

/**
 * Streams the decrypted plaintext to disk.
 *  - Chrome/Edge: File System Access API (writes directly to disk — ideal for
 *    very large files, no RAM spike).
 *  - Others: Blob fallback (kept in memory; fine up to ~1-2 GB).
 * Returns "file" when streamed straight to disk, "blob" otherwise.
 */
export async function savePlainStream(
  plain: ReadableStream<Uint8Array>,
  meta: FileMeta,
  onProgress?: (bytes: number) => void
): Promise<"file" | "blob"> {
  const counted = plain.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        onProgress?.(chunk.byteLength);
        controller.enqueue(chunk);
      },
    })
  );

  const picker = (window as unknown as {
    showSaveFilePicker?: (opts?: unknown) => Promise<{
      createWritable: () => Promise<WritableStream>;
    }>;
  }).showSaveFilePicker;

  if (typeof picker === "function") {
    try {
      const dot = meta.name.lastIndexOf(".");
      const ext = dot > 0 ? meta.name.slice(dot) : "";
      const types = ext
        ? [
            {
              description: "Arquivo",
              accept: { [meta.mime || "application/octet-stream"]: [ext] },
            },
          ]
        : undefined;
      const handle = await picker({ suggestedName: meta.name, types });
      const writable = await handle.createWritable();
      await counted.pipeTo(writable as unknown as WritableStream);
      return "file";
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        throw new DownloadCancelledError();
      }
      // NotAllowedError (user activation expired) → Blob fallback below.
    }
  }

  const blob = await new Response(counted as unknown as BodyInit).blob();
  const finalBlob =
    blob.type === meta.mime ? blob : new Blob([blob], { type: meta.mime });
  const url = URL.createObjectURL(finalBlob);
  const a = document.createElement("a");
  a.href = url;
  a.download = meta.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return "blob";
}
