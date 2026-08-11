"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  EyeOff,
  Flame,
  HardDriveDownload,
  KeyRound,
  Loader2,
  Lock,
  ShieldX,
  Radio,
} from "lucide-react";
import { parseFragment } from "@/lib/link";
import {
  DownloadCancelledError,
  ReceiverSession,
  savePlainStream,
  type ReceiverStatus,
} from "@/lib/rtc";
import {
  createDecryptStream,
  deriveContentKey,
  formatBytes,
} from "@/lib/crypto/engine";
import { base64UrlToBytes } from "@/lib/crypto/encoding";
import type { FileMeta } from "@/lib/types";

type Props = {
  id: string;
};

type Phase = "idle" | "decrypting" | "done" | "failed";

export default function DownloadCard({ id }: Props) {
  const [keyState, setKeyState] = useState<{
    key: string | null;
    salt: string | null;
    burn: boolean;
  }>({ key: null, salt: null, burn: false });
  const [status, setStatus] = useState<ReceiverStatus | null>(null);
  const [password, setPassword] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [fileInfo, setFileInfo] = useState<FileMeta | null>(null);
  const [failedMsg, setFailedMsg] = useState("");
  const [savedVia, setSavedVia] = useState<"file" | "blob" | null>(null);
  const sessionRef = useRef<ReceiverSession | null>(null);

  const needsPassword = keyState.salt !== null;

  const startSession = useCallback(
    (parsed: { key: string | null; salt: string | null }) => {
      if (!parsed.key) return;
      sessionRef.current?.close();
      const session = new ReceiverSession({
        hostId: id,
        key: parsed.key,
        salt: parsed.salt,
        onStatus: (s) => setStatus(s),
      });
      sessionRef.current = session;
      setStatus(null);
      setPhase("idle");
      setFailedMsg("");
      setProgress(0);
      session.start().catch(() => {
        /* status already reports the error */
      });
    },
    [id]
  );

  useEffect(() => {
    const parsed = parseFragment(window.location.hash);
    setKeyState(parsed);
    startSession(parsed);
    return () => {
      sessionRef.current?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, startSession]);

  const download = useCallback(async () => {
    const session = sessionRef.current;
    const key = keyState.key;
    if (!session || !key) return;
    setPhase("decrypting");
    setProgress(0);
    setFailedMsg("");
    try {
      session.begin();
      const urlKey = base64UrlToBytes(key);
      const salt = needsPassword ? keyState.salt : null;
      if (needsPassword && !salt) {
        throw new Error("O link não contém o salt necessário para a senha.");
      }
      const cryptoKey = await deriveContentKey(
        urlKey,
        needsPassword ? password : null,
        salt ? base64UrlToBytes(salt) : null
      );

      const { meta, stream } = await createDecryptStream(
        session.ciphertext,
        cryptoKey
      );
      setFileInfo(meta);

      let received = 0;
      const via = await savePlainStream(stream, meta, (bytes) => {
        received += bytes;
        setProgress(
          Math.min(100, Math.round((received / Math.max(meta.size, 1)) * 100))
        );
      });
      setSavedVia(via);
      session.sendDone();
      setPhase("done");
    } catch (err) {
      session.close();
      const isOperationError =
        err instanceof Error && err.name === "OperationError";
      const msg =
        err instanceof DownloadCancelledError
          ? "Download cancelado."
          : isOperationError
            ? needsPassword
              ? "Senha incorreta."
              : "A chave do link está incorreta ou o arquivo foi adulterado."
            : session.sourceError ??
              (err instanceof Error
                ? err.message
                : "Falha durante o download.");
      setFailedMsg(msg);
      setPhase("failed");
    }
  }, [keyState, needsPassword, password]);

  const connecting =
    status?.kind === "connecting" ||
    (status === null && phase === "idle" && keyState.key !== null);

  return (
    <div className="card-panel mx-auto w-full max-w-lg p-8">
      {keyState.key === null ? (
        <div className="flex flex-col items-center py-8 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10 text-red-400">
            <ShieldX size={28} />
          </div>
          <h2 className="mb-2 text-lg font-semibold text-white">
            Link sem chave
          </h2>
          <p className="text-sm leading-relaxed text-gray-400">
            Este link não contém a chave de descriptografia (#k=...). Verifique
            se você copiou o link inteiro.
          </p>
        </div>
      ) : connecting ? (
        <div className="flex flex-col items-center py-8 text-center">
          <Loader2 size={34} className="mb-3 animate-spin text-violetd-glow" />
          <p className="mb-1 text-sm text-gray-300">Conectando ao remetente...</p>
          <p className="text-xs text-gray-600">via WebRTC (P2P) — sem servidores de arquivo</p>
        </div>
      ) : status?.kind === "error" ? (
        <div className="flex flex-col items-center py-8 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10 text-red-400">
            <ShieldX size={28} />
          </div>
          <h2 className="mb-2 text-lg font-semibold text-white">
            Remetente indisponível
          </h2>
          <p className="text-sm leading-relaxed text-gray-400">{status.message}</p>
        </div>
      ) : phase === "decrypting" ? (
        <div className="flex flex-col items-center py-6 text-center">
          <Loader2 size={36} className="mb-3 animate-spin text-violetd-glow" />
          <p className="mb-1 text-sm font-medium text-white">
            {fileInfo ? `Recebendo e decifrando ${fileInfo.name}` : "Recebendo arquivo cifrado..."}
          </p>
          <p className="mb-4 text-xs text-gray-500">
            {fileInfo ? `AES-256-GCM · ${formatBytes(fileInfo.size)}` : "Descriptografia em tempo real"}
          </p>
          <div className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-null-edge">
            <div
              className="h-full rounded-full bg-gradient-to-r from-violetd-deep to-violetd-glow transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-gray-500">{progress}%</p>
        </div>
      ) : phase === "done" ? (
        <div className="flex flex-col items-center py-8 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-400">
            <CheckCircle2 size={28} />
          </div>
          <h2 className="mb-1 text-lg font-semibold text-white">
            Download concluído
          </h2>
          <p className="text-sm text-gray-400">
            {fileInfo?.name} foi decifrado no seu navegador.
          </p>
          <p className="mt-2 flex items-center gap-2 text-xs text-gray-500">
            {savedVia === "file" ? (
              <>
                <HardDriveDownload size={13} /> Salvo direto no disco
              </>
            ) : (
              <>
                <Download size={13} /> Arquivo baixado
              </>
            )}
          </p>
          {keyState.burn && (
            <p className="mt-3 flex items-center gap-2 rounded-full border border-orange-500/30 bg-orange-500/10 px-3 py-1 text-xs text-orange-300">
              <Flame size={13} /> Modo queimar-após-ler: nada restou em nenhum servidor
            </p>
          )}
        </div>
      ) : phase === "failed" ? (
        <div className="flex flex-col items-center py-6 text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10 text-red-400">
            <AlertTriangle size={28} />
          </div>
          <h2 className="mb-2 text-lg font-semibold text-white">
            Não foi possível decifrar
          </h2>
          <p className="mb-5 text-sm text-gray-400">{failedMsg}</p>
          <button
            onClick={() => startSession(keyState)}
            className="btn-ghost"
          >
            <KeyRound size={16} /> Tentar novamente
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-violetd-soft/15 text-violetd-glow">
            <Download size={28} />
          </div>
          <h2 className="mb-1 text-lg font-semibold text-white">
            Arquivo protegido
          </h2>
          <p className="mb-3 flex items-center gap-2 text-sm text-gray-400">
            <Radio size={14} className="text-emerald-400" />
            Conectado ao remetente · AES-256-GCM
          </p>

          {keyState.burn && (
            <div className="mb-5 flex w-full items-start gap-3 rounded-xl border border-orange-500/30 bg-orange-500/10 p-4 text-left">
              <Flame size={20} className="mt-0.5 shrink-0 text-orange-400" />
              <div>
                <p className="text-sm font-medium text-orange-200">
                  O remetente ativou o modo queimar-após-leitura.
                </p>
                <p className="text-xs text-orange-300/70">
                  A sessão será encerrada assim que o download terminar. Baixe e
                  salve agora.
                </p>
              </div>
            </div>
          )}

          <div className="mb-5 flex w-full items-start gap-3 rounded-xl border border-null-edge bg-null-black p-4 text-left">
            <EyeOff size={18} className="mt-0.5 shrink-0 text-violetd-glow" />
            <p className="text-xs leading-relaxed text-gray-400">
              O arquivo cifrado vem direto do navegador do remetente. Em Chrome
              ou Edge, o download é gravado direto no disco — ideal para
              arquivos grandes.
            </p>
          </div>

          {needsPassword && (
            <label className="mb-5 block w-full text-left">
              <span className="mb-1.5 flex items-center gap-2 text-xs text-gray-400">
                <Lock size={13} className="text-violetd-glow" />
                Este arquivo exige senha
              </span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Senha definida pelo remetente"
                className="input-dark"
              />
            </label>
          )}

          <button onClick={download} className="btn-primary w-full py-3">
            <Download size={18} /> Descriptografar e baixar
          </button>

          <p className="mt-4 flex items-center gap-1.5 text-xs text-gray-600">
            <EyeOff size={13} />
            A chave é processada localmente, no seu navegador.
          </p>
        </div>
      )}
    </div>
  );
}
