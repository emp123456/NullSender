import Link from "next/link";
import { ShieldCheck } from "lucide-react";

export default function Header() {
  return (
    <header className="flex items-center justify-between py-6">
      <Link href="/" className="group flex items-center gap-2.5">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violetd-soft text-white shadow-glow-purple transition group-hover:bg-violetd-glow">
          <ShieldCheck size={20} />
        </span>
        <span className="text-lg font-semibold tracking-tight text-white">
          Null<span className="text-violetd-glow">Sender</span>
        </span>
      </Link>
      <nav className="flex items-center gap-1 text-sm text-gray-400">
        <Link
          href="/about"
          className="rounded-lg px-3 py-1.5 transition hover:bg-null-surface hover:text-white"
        >
          Como funciona
        </Link>
        <a
          href="https://github.com"
          target="_blank"
          rel="noreferrer"
          className="rounded-lg px-3 py-1.5 transition hover:bg-null-surface hover:text-white"
        >
          GitHub
        </a>
      </nav>
    </header>
  );
}
