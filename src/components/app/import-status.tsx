import { Badge } from "@/components/ui/badge";

const MAP: Record<string, { tone: "good" | "warn" | "bad" | "neutral" | "brand"; label: string }> = {
  uploaded: { tone: "warn", label: "Needs mapping" },
  mapped: { tone: "brand", label: "Ready to import" },
  committing: { tone: "neutral", label: "Importing" },
  committed: { tone: "good", label: "Imported" },
  failed: { tone: "bad", label: "Failed" },
};

export function ImportStatusBadge({ status }: { status: string }) {
  const s = MAP[status] ?? { tone: "neutral" as const, label: status };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}
