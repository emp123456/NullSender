"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Clipboard,
  Clock,
  FileLock2,
  Flame,
  Link2,
  Loader2,
  Lock,
  Radio,
  Settings2,
  ShieldOff,
  UploadCloud,
  X,
} from "lucide-react";
import { EXPIRY_OPTIONS, MAX_UPLOAD_BYTES } from "@/lib/config";
import { SenderSession, type SenderStatus } from "@/lib/rtc";
import { formatBytes, generateKey, randomSalt } from "@/lib/crypto/engine";
import { bytesToBase64Url } from "@/lib/crypto/encoding";

type Ui =
  | { kind: "idle" }
  | { kind: "linking" }
  | { kind: "waiting"; link: string; expiresAt: number | null }
  | { kind: "connected" }
  | { kind: "transferring"; sent: number; expected: number }
  | { kind: "done"; downloads: number; final: boolean }
  | { kind: "ended"; reason: "expired" | "cancelled" }
  | { kind: "error"; message: string };

const formatCipher = (n: number) => `${formatBytes(n)}`;

export default function UploadCard() {
  const [file, setFile] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const [ui, setUi] = useState<Ui>({ kind: "idle" });
  const [copied, setCopied] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [link, setLink] = useState("");

  const [expiryIdx, setExpiryIdx] = useState(2);
  const [maxDownloads, setMaxDownloads] = useState(1);
  const [burnAfterRead, setBurnAfterRead] = useState(true);
  const [password, setPassword] = useState("");
  const [showSettings, setShowSettings] = useState(true);

  const inputRef = useRef<HTMLInputElement>(null);
  const senderRef = useRef<SenderSession | null>(null);
  const [fileName, setFileName] = useState("");

  const pick = useCallback((f: File | null) => {
    if (!f) return;
    if (f.size > MAX_UPLOAD_BYTES) {
      setUi({
        kind: "error",
        message: `O arquivo tem ${formatBytes(f.size)} — o limite é ${formatBytes(
          MAX_UPLOAD_BYTES
        )}.`,
      });
      return;
    }
    setFile(f);
    setFileName(f.name);
    setUi({ kind: "idle" });
    setCopied(false);
  }, []);

  const start = async () => {
    if (!file) return;
    setUi({ kind: "linking" });
    setCopied(false);
    try {
      const urlKey = generateKey();
      const salt = password ? bytesToBase64Url(randomSalt()) : null;
      const session = new SenderSession({
        file,
        key: urlKey,
        salt,
        password: password || null,
        expirySeconds: EXPIRY_OPTIONS[expiryIdx].seconds,
        maxDownloads,
        burnAfterRead,
        onStatus: (s: SenderStatus) => {
          if (s.kind === "waiting") setLink(s.link);
          setUi(s);
        },
      });
      senderRef.current = session;
    } catch {
      setUi({ kind: "error", message: "Não foi possível iniciar a sessão de envio." });
    }
  };

  const cancel = () => {
    senderRef.current?.close("cancelled");
    senderRef.current = null;
    setUi({ kind: "idle" });
  };

  const reset = () => {
    senderRef.current?.close("cancelled");
    senderRef.current = null;
    setFile(null);
    setFileName("");
    setLink("");
    setUi({ kind: "idle" });
    setCopied(false);
  };

  useEffect(() => {
    if (ui.kind !== "waiting" || !ui.expiresAt) {
      setRemaining(null);
      return;
    }
    const expiresAt = ui.expiresAt;
    const tick = () =>
      setRemaining(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [ui]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (ui.kind === "done" && ui.final) {
    return (
      <div className="card-panel p-8 text-center">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-violetd-soft/15 text-violetd-glow">
          <Check size={34} />
        </div>
        <h2 className="mb-2 text-xl font-semibold text-white">
          Arquivo enviado para {ui.downloads === 1 ? "1 dispositivo" : `${ui.downloads} dispositivos`}
        </h2>
        <p className="mb-6 text-sm text-gray-400">
          O ciphertext viajou direto do seu navegador para o do destinatário —
          nenhum servidor armazenou o arquivo.
          {burnAfterRead && ui.final && (
            <>
              <br />
              <span className="text-orange-300">
                Como o modo &quot;queimar após leitura&quot; estava ativo, não existe cópia em lugar nenhum.
              </span>
            </>
          )}
        </p>
        <button onClick={reset} className="btn-ghost">
          <UploadCloud size={16} /> Enviar outro arquivo
        </button>
      </div>
    );
  }

  if (ui.kind === "ended" && ui.reason === "expired") {
    return (
      <div className="card-panel p-8 text-center">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-400">
          <Clock size={32} />
        </div>
        <h2 className="mb-2 text-xl font-semibold text-white">Sessão expirada</h2>
        <p className="mb-6 text-sm text-gray-400">
          Nenhum destinatário abriu o link dentro do prazo. A sessão foi encerrada
          e nada foi transmitido.
        </p>
        <button onClick={reset} className="btn-ghost">
          <UploadCloud size={16} /> Tentar novamente
        </button>
      </div>
    );
  }

  if (ui.kind === "error") {
    return (
      <div className="card-panel p-8 text-center">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-red-500/10 text-red-400">
          <X size={32} />
        </div>
        <h2 className="mb-2 text-xl font-semibold text-white">Não foi possível enviar</h2>
        <p className="mb-6 text-sm text-gray-400">{ui.message}</p>
        <button onClick={() => setUi({ kind: "idle" })} className="btn-ghost">
          <UploadCloud size={16} /> Tentar novamente
        </button>
      </div>
    );
  }

  if (
    ui.kind === "waiting" ||
    ui.kind === "connected" ||
    ui.kind === "transferring" ||
    (ui.kind === "done" && !ui.final)
  ) {
    const pct =
      ui.kind === "transferring" && ui.expected > 0
        ? Math.min(100, Math.round((ui.sent / ui.expected) * 100))
        : 0;
    const busy = ui.kind === "connected" || ui.kind === "transferring";
    return (
      <div className="card-panel p-6 sm:p-8">
        <div className="mb-4 flex items-center gap-3 rounded-xl border border-violetd-soft/30 bg-violetd-deep/15 px-4 py-3">
          <Radio size={18} className={busy ? "animate-pulse text-violetd-glow" : "text-violetd-glow"} />
          <p className="text-sm text-gray-300">
            {ui.kind === "waiting" && (
              <>Aguardando o destinatário abrir o link...</>
            )}
            {ui.kind === "connected" && <>Destinatário conectado — enviando...</>}
            {ui.kind === "transferring" && (
              <>Enviando {formatCipher(ui.sent)} de {formatCipher(ui.expected)} cifrados</>
            )}
            {ui.kind === "done" && !ui.final && (
              <>
                {ui.downloads === 1
                  ? "1 download concluído — aguardando próximos destinatários..."
                  : `${ui.downloads} downloads concluídos — aguardando próximos...`}
              </>
            )}
          </p>
        </div>

        {ui.kind === "transferring" && (
          <div className="mb-5">
            <div className="h-2 w-full overflow-hidden rounded-full bg-null-edge">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violetd-deep to-violetd-glow transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="mt-2 text-xs text-gray-500">{pct}%</p>
          </div>
        )}

        {(ui.kind === "waiting" || (ui.kind === "done" && !ui.final)) && (
          <>
            <p className="mb-2 text-xs font-medium text-gray-400">
              Envie este link para o destinatário (a chave está no fragmento &quot;#&quot; e
              nunca trafega pelo servidor):
            </p>
            <div className="mb-3 flex max-w-xl items-center gap-2 rounded-xl border border-null-edge bg-null-black px-4 py-3 text-left">
              <code className="flex-1 truncate text-xs text-violetd-glow">{link}</code>
              <button onClick={() => copy(link)} className="btn-ghost !px-3 !py-1.5 text-xs" title="Copiar link">
                {copied ? <Check size={15} /> : <Clipboard size={15} />}
                <span className="hidden sm:inline">{copied ? "Copiado" : "Copiar"}</span>
              </button>
            </div>
            <div className="mb-3 flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-left">
              <Link2 size={18} className="mt-0.5 shrink-0 text-amber-400" />
              <p className="text-xs text-amber-200/90">
                Mantenha esta aba aberta. A transferência só acontece quando o
                destinatário abrir o link — ambos os navegadores se conectam
                diretamente (P2P).{" "}
                {remaining !== null && (
                  <span className="font-medium">
                    Faltam {remaining}s até a sessão expirar.
                  </span>
                )}
              </p>
            </div>
          </>
        )}

        {busy && (
          <div className="mb-4 flex items-center gap-2 text-xs text-gray-500">
            <Loader2 size={14} className="animate-spin text-violetd-glow" />
            Transferência P2P em andamento — não feche esta aba.
          </div>
        )}

        {!busy && (
          <button onClick={cancel} className="btn-ghost">
            <ShieldOff size={16} /> Encerrar sessão
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="card-panel p-6 sm:p-8">
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={(e) => pick(e.target.files?.[0] ?? null)}
      />

      {ui.kind === "linking" ? (
        <div className="flex flex-col items-center py-6 text-center">
          <Loader2 size={40} className="mb-4 animate-spin text-violetd-glow" />
          <h3 className="mb-1 font-medium text-white">Gerando link seguro...</h3>
          <p className="mb-4 text-xs text-gray-500">
            aguarde o registro no servidor de sinalização
          </p>
          <p className="text-xs text-gray-600">
            O arquivo ainda não saiu da sua máquina — a criptografia só começa
            quando o destinatário se conectar.
          </p>
        </div>
      ) : (
        <>
          <div
            role="button"
            tabIndex={0}
            onClick={() => inputRef.current?.click()}
            onKeyDown={(e) => e.key === "Enter" && inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              pick(e.dataTransfer.files?.[0] ?? null);
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-12 text-center transition ${
              drag
                ? "border-violetd-glow bg-violetd-deep/20 shadow-glow-purple"
                : "border-null-edge bg-null-black hover:border-violetd-soft/60"
            }`}
          >
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-violetd-soft/15 text-violetd-glow">
              <UploadCloud size={28} />
            </div>
            <p className="mb-1 font-medium text-white">
              {fileName || "Arraste um arquivo aqui"}
            </p>
            <p className="text-xs text-gray-500">
              ou clique para selecionar · até {formatBytes(MAX_UPLOAD_BYTES)}
            </p>
          </div>

          <button
            onClick={() => setShowSettings((s) => !s)}
            className="mt-4 flex w-full items-center justify-between rounded-xl border border-null-edge bg-null-black px-4 py-3 text-sm text-gray-300 transition hover:border-violetd-soft/50"
          >
            <span className="flex items-center gap-2">
              <Settings2 size={16} className="text-violetd-glow" />
              Configurações de privacidade
            </span>
            <span
              className={`text-violetd-glow transition-transform ${
                showSettings ? "rotate-180" : ""
              }`}
            >
              ▾
            </span>
          </button>

          {showSettings && (
            <div className="mt-3 grid gap-4 rounded-xl border border-null-edge bg-null-black p-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs text-gray-400">
                  A sessão expira se ninguém abrir em
                </span>
                <select
                  value={expiryIdx}
                  onChange={(e) => setExpiryIdx(Number(e.target.value))}
                  className="input-dark"
                >
                  {EXPIRY_OPTIONS.map((o, i) => (
                    <option key={o.label} value={i}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs text-gray-400">
                  Máximo de downloads
                </span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={maxDownloads}
                  onChange={(e) =>
                    setMaxDownloads(Math.max(1, Number(e.target.value)))
                  }
                  className="input-dark"
                />
              </label>

              <label className="flex items-center gap-3 rounded-xl border border-null-edge bg-null-black px-4 py-3 sm:col-span-2">
                <input
                  type="checkbox"
                  checked={burnAfterRead}
                  onChange={(e) => setBurnAfterRead(e.target.checked)}
                  className="h-4 w-4 accent-violetd-soft"
                />
                <span className="flex items-center gap-2 text-sm text-gray-300">
                  <Flame size={15} className="text-orange-400" />
                  Queimar após leitura (encerra a sessão no primeiro download)
                </span>
              </label>

              <label className="block sm:col-span-2">
                <span className="mb-1.5 flex items-center gap-2 text-xs text-gray-400">
                  <Lock size={13} className="text-violetd-glow" />
                  Senha adicional (opcional — deriva uma 2ª chave via PBKDF2)
                </span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Defina uma senha para reforçar a proteção"
                  className="input-dark"
                />
              </label>
            </div>
          )}

          <button
            onClick={start}
            disabled={!file}
            className="btn-primary mt-5 w-full py-3 text-base"
          >
            <FileLock2 size={18} />
            Criptografar e gerar link
          </button>
        </>
      )}
    </div>
  );
}
