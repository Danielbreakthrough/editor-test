import { Loader2 } from "lucide-react";

export function EditorFallback({ title = "Loading workspace…" }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-canvas text-muted-foreground">
      <Loader2 className="size-6 animate-spin text-primary" />
      <p className="font-display text-sm font-semibold">{title}</p>
    </div>
  );
}
