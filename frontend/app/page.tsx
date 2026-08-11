import Header from "@/components/Header";
import UploadCard from "@/components/UploadCard";
import { KeyRound, Radar, Timer, UserCheck } from "lucide-react";

const features = [
  {
    icon: KeyRound,
    title: "Chave só no link",
    desc: "A chave AES-256-GCM vive no fragmento (#) da URL e nunca toca servidor algum.",
  },
  {
    icon: UserCheck,
    title: "Direto de navegador para navegador",
    desc: "P2P via WebRTC: o arquivo cifrado nunca passa por um servidor de armazenamento.",
  },
  {
    icon: Timer,
    title: "Nada fica para trás",
    desc: "Quando a transferência termina, o ciphertext só existiu nas duas máquinas. Modo queimar-após-ler encerra a sessão no primeiro download.",
  },
  {
    icon: Radar,
    title: "Zero-knowledge",
    desc: "Sem chave, sem conteúdo, sem nome de arquivo em logs. O servidor de sinalização só conecta os navegadores.",
  },
];

export default function Home() {
  return (
    <>
      <Header />
      <main className="flex flex-1 flex-col items-center">
        <section className="max-w-2xl pt-10 text-center sm:pt-16">
          <span className="mb-4 inline-flex items-center gap-2 rounded-full border border-violetd-soft/30 bg-violetd-deep/20 px-3 py-1 text-xs text-violetd-glow">
            <UserCheck size={13} />
            Transmissão direta · Privacidade Zero-Knowledge
          </span>
          <h1 className="mb-4 text-4xl font-bold tracking-tight text-white sm:text-5xl">
            Envie arquivos que{" "}
            <span className="bg-gradient-to-r from-violetd-glow to-violetd-soft bg-clip-text text-transparent">
              ninguém
            </span>{" "}
            além do destinatário vê.
          </h1>
          <p className="mb-10 text-gray-400">
            A criptografia acontece no seu navegador antes de qualquer byte sair
            da máquina. O arquivo vai direto do seu navegador para o do
            destinatário — nenhum servidor o armazena.
          </p>
        </section>

        <UploadCard />

        <section className="mt-14 grid w-full max-w-3xl grid-cols-1 gap-4 pb-16 sm:grid-cols-2">
          {features.map((f) => (
            <div key={f.title} className="card-panel p-5">
              <f.icon className="mb-3 text-violetd-glow" size={22} />
              <h3 className="mb-1 text-sm font-semibold text-white">{f.title}</h3>
              <p className="text-xs leading-relaxed text-gray-500">{f.desc}</p>
            </div>
          ))}
        </section>
      </main>
    </>
  );
}
