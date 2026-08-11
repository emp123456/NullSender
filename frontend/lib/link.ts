import { SITE_URL } from "@/lib/config";
import type { ShareLinkInfo } from "@/lib/types";

/** Builds the shareable link: https://site/v/{peerId}#k={key}&s={salt}&b={burn} */
export function buildShareUrl(info: ShareLinkInfo): string {
  const fragment = new URLSearchParams();
  fragment.set("k", info.key);
  if (info.salt) fragment.set("s", info.salt);
  if (info.burn) fragment.set("b", "1");
  return `${SITE_URL}/v/${info.id}#${fragment.toString()}`;
}

/** Parses the URL fragment (never sent to any server). */
export function parseFragment(hash: string): {
  key: string | null;
  salt: string | null;
  burn: boolean;
} {
  if (!hash || !hash.startsWith("#")) {
    return { key: null, salt: null, burn: false };
  }
  const params = new URLSearchParams(hash.slice(1));
  return {
    key: params.get("k"),
    salt: params.get("s"),
    burn: params.get("b") === "1",
  };
}

const PEER_ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Generates a short, URL-safe WebRTC peer id. PeerJS ids must start and end
 * with an alphanumeric character.
 */
export function generatePeerId(length = 12): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let s = "";
  for (let i = 0; i < bytes.length; i++) {
    s += PEER_ID_CHARS[bytes[i] % PEER_ID_CHARS.length];
  }
  return s;
}
