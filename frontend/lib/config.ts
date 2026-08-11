export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

// Max upload in bytes. P2P means there is no server buffer, so the only real
// constraint is the recipient's browser (use Chrome/Edge for very large files,
// which streams straight to disk via the File System Access API).
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB
export const CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB AES-GCM stream chunks
export const WIRE_CHUNK_SIZE = 64 * 1024; // 64 KB per WebRTC datagram

export const PASSWORD_ITERATIONS = 150_000;

export const FORMAT_MAGIC = new TextEncoder().encode("NS02");
export const FORMAT_VERSION = "NS02";

// --- WebRTC signaling (PeerJS) ---------------------------------------------
// Self-hosted PeerServer (see /signaling). Falls back to the PeerJS cloud if
// you leave NEXT_PUBLIC_PEERJS_HOST empty.
export const PEER_HOST =
  process.env.NEXT_PUBLIC_PEERJS_HOST ?? "localhost";
export const PEER_PORT = Number(
  process.env.NEXT_PUBLIC_PEERJS_PORT ?? "9000"
);
export const PEER_PATH = process.env.NEXT_PUBLIC_PEERJS_PATH ?? "/";
export const PEER_SECURE = process.env.NEXT_PUBLIC_PEERJS_SECURE === "true";

export const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

export type ExpiryOption = {
  label: string;
  seconds: number | null; // null = unlimited (keep session open indefinitely)
};

export const EXPIRY_OPTIONS: ExpiryOption[] = [
  { label: "5 minutos", seconds: 5 * 60 },
  { label: "1 hora", seconds: 60 * 60 },
  { label: "12 horas", seconds: 12 * 60 * 60 },
  { label: "24 horas", seconds: 24 * 60 * 60 },
  { label: "7 dias", seconds: 7 * 24 * 60 * 60 },
  { label: "Sem expiração", seconds: null },
];
