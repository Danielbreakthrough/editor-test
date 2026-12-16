import Link from "next/link";
import { FileText } from "lucide-react";

export default function Navbar() {
  return (
    <header className="sticky top-0 z-30 border-b border-border/80 bg-background/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href="/" className="inline-flex items-center gap-2.5 rounded-lg text-foreground" aria-label="DocNaija PDF editor home">
          <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground">
            <FileText className="size-5" aria-hidden="true" />
          </span>
          <span className="font-display text-lg font-extrabold tracking-tight">Doc<span className="text-primary">Naija</span></span>
        </Link>
        <span className="rounded-full border border-border bg-card px-3 py-1.5 text-xs font-semibold text-muted-foreground sm:text-sm">
          Editor preview · no account needed
        </span>
      </div>
    </header>
  );
}
