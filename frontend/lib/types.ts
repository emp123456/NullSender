export type FileMeta = {
  name: string;
  mime: string;
  size: number;
};

export type UploadSettings = {
  expirySeconds: number | null;
  maxDownloads: number;
  burnAfterRead: boolean;
  password: string | null;
};

export type ShareLinkInfo = {
  id: string;
  key: string; // raw 32-byte key, base64url
  salt: string | null; // base64url, present when password-protected
  burn?: boolean; // session self-destructs after first download
};

export type ServerMeta = {
  id: string;
  size: number;
  maxDownloads: number;
  currentDownloads: number;
  expiresAt: number | null;
  burnAfterRead: boolean;
  hasPassword: boolean;
};

export type DecryptResult = {
  blob: Blob;
  meta: FileMeta;
};
