import { Badge } from "@/components/ui/badge";

export const STATUS_TEXT: Record<string, { label: string; tone: "brand" | "good" | "neutral" | "warn" }> = {
  open: { label: "Waiting on Deep Cluster", tone: "brand" },
  answered: { label: "Answered", tone: "good" },
  resolved: { label: "Resolved", tone: "neutral" },
};

export function SupportStatus({ status, staffView = false }: { status: string; staffView?: boolean }) {
  const s = STATUS_TEXT[status] ?? { label: status, tone: "neutral" as const };
  const label = staffView && status === "open" ? "Waiting on us" : staffView && status === "answered" ? "Waiting on customer" : s.label;
  return <Badge tone={s.tone}>{label}</Badge>;
}

type Msg = { id: string; authorType: string; authorName: string | null; body: string; createdAt: Date };

export function SupportThread({ messages, fmt }: { messages: Msg[]; fmt: (d: Date) => string }) {
  return (
    <ol className="space-y-3">
      {messages.map((m) => (
        <li key={m.id} className={m.authorType === "staff" ? "rounded-lg border border-brand/30 bg-brand/5 p-4" : "rounded-lg border border-border bg-surface p-4"}>
          <p className="text-xs text-muted"><span className="font-medium text-text">{m.authorName ?? (m.authorType === "staff" ? "Deep Cluster" : "Customer")}</span> · {fmt(m.createdAt)}</p>
          <p className="mt-2 whitespace-pre-wrap text-sm">{m.body}</p>
        </li>
      ))}
    </ol>
  );
}
