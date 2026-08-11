import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter" });

export const metadata: Metadata = {
  title: "NullSender — envio P2P de arquivos com privacidade zero-knowledge",
  description:
    "Criptografe arquivos no navegador (AES-256-GCM) e envie direto para o destinatário via WebRTC. Nenhum servidor armazena ou vê o arquivo: nem conteúdo, nem chave, nem nome.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="pt-BR" className={inter.variable}>
      <body className="min-h-screen bg-null-black font-sans text-gray-200">
        <div className="pointer-events-none fixed inset-0 z-0">
          <div className="absolute -top-32 left-1/2 h-72 w-[42rem] -translate-x-1/2 rounded-full bg-violetd-deep/40 blur-[110px]" />
          <div className="absolute bottom-0 right-0 h-72 w-96 rounded-full bg-violetd-soft/10 blur-[120px]" />
        </div>
        <div className="relative z-10 mx-auto flex min-h-screen w-full max-w-5xl flex-col px-5">
          {children}
        </div>
      </body>
    </html>
  );
}
