import Header from "@/components/Header";
import {
  FileCode2,
  Fingerprint,
  KeyRound,
  Link2,
  Lock,
  Radar,
  ShieldCheck,
  Trash2,
} from "lucide-react";

const steps = [
  {
    icon: Lock,
    title: "1. Criptografia no navegador",
    code: "AES-GCM-256 · Web Crypto API",
    desc: "O arquivo original é lido, dividido em blocos de 5 MB e cifrado na sua máquina com uma chave aleatória de 256 bits. Nada além de ciphertext sai do seu dispositivo.",
  },
  {
    icon: KeyRound,
    title: "2. A chave vive só no fragmento (#)",
    code: "location.hash · RFC 3986",
    desc: "O link montado tem o formato /v/ID#k=CHAVE. Pela especificação HTTP, tudo o que vem depois do '#' é tratado como âncora e NUNCA é enviado a servidores. O servidor de sinalização não tem — e não pode obter — a chave.",
  },
  {
    icon: Fingerprint,
    title: "3. Senha opcional vira uma segunda chave",
    code: "PBKDF2-SHA256 · 150.000 iterações",
    desc: "A senha é derivada com PBKDF2 e um salt aleatório, gerando uma chave de 256 bits que é combinada (XOR) com a chave do link. Decifrar exige as duas. O salt trafega apenas no fragmento.",
  },
  {
    icon: Link2,
    title: "4. Metadados também são cifrados",
    code: "dentro do payload AES-GCM",
    desc: "Nome original, tipo MIME e tamanho real do arquivo são criptografados junto com os dados. Nenhum intermediário vê nome, tamanho ou conteúdo.",
  },
  {
    icon: Radar,
    title: "5. Transmissão direta (P2P via WebRTC)",
    code: "DataChannel · DTLS-SRTP",
    desc: "Os dois navegadores se conectam diretamente entre si. O único servidor envolvido é o de sinalização (PeerServer), que troca oferta/resposta de conexão e NUNCA recebe o arquivo. O canal de dados é criptografado com DTLS entre as duas máquinas.",
  },
  {
    icon: Trash2,
    title: "6. Nada fica para trás",
    code: "sem storage · burn after read · TTL",
    desc: "Como o arquivo nunca é armazenado, ao final da transferência ele só existiu nas memórias dos dois navegadores. O modo 'queimar após leitura' encerra a sessão no primeiro download; a expiração limita quanto tempo o remetente espera por um destinatário.",
  },
];

const guarantees = [
  "A chave AES, o IV e a senha nunca saem do navegador — nem o servidor de sinalização nem a rede os veem.",
  "Sem a chave do fragmento, o ciphertext é indistinguível de ruído aleatório (AES-GCM-256 é resistente a ataques de texto-plano conhecido).",
  "Alterar qualquer byte do payload invalida o GCM-tag: o arquivo é rejeitado antes de qualquer descriptografia.",
  "O servidor de sinalização registra apenas IDs de peer e timestamps — nunca nomes de arquivo, conteúdo ou chaves.",
  "O canal WebRTC é criptografado ponto a ponto (DTLS), então o tráfego entre os navegadores também é protegido.",
];

export default function AboutPage() {
  return (
    <>
      <Header />
      <main className="mx-auto flex max-w-3xl flex-1 flex-col pb-20">
        <section className="py-12 text-center">
          <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-violetd-soft/30 bg-violetd-deep/20 px-3 py-1 text-xs text-violetd-glow">
            <ShieldCheck size={13} /> Auditoria de segurança
          </span>
          <h1 className="mb-4 text-3xl font-bold tracking-tight text-white sm:text-4xl">
            Por que é matematicamente impossível lermos seus arquivos
          </h1>
          <p className="mx-auto max-w-xl text-gray-400">
            Toda a matemática acontece no seu navegador, e o arquivo viaja
            direto para o navegador do destinatário. Este site não possui acesso
            a chaves, senhas ou conteúdo — e o código-fonte abaixo prova isso.
          </p>
        </section>

        <section className="grid gap-4">
          {steps.map((s) => (
            <div key={s.title} className="card-panel p-6">
              <div className="mb-3 flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-violetd-soft/15 text-violetd-glow">
                  <s.icon size={20} />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-white">{s.title}</h2>
                  <p className="font-mono text-[11px] text-violetd-glow">{s.code}</p>
                </div>
              </div>
              <p className="text-sm leading-relaxed text-gray-400">{s.desc}</p>
            </div>
          ))}
        </section>

        <section className="mt-10 card-panel p-6">
          <div className="mb-4 flex items-center gap-2">
            <FileCode2 size={18} className="text-violetd-glow" />
            <h2 className="text-sm font-semibold text-white">
              Garantias formais do motor criptográfico
            </h2>
          </div>
          <ul className="space-y-3">
            {guarantees.map((g) => (
              <li key={g} className="flex items-start gap-3 text-sm text-gray-400">
                <ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-400" />
                <span>{g}</span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
