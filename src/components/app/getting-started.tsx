import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { Card, CardHeader } from "@/components/ui/card";
import type { Step } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

/** The getting-started checklist on Overview, with a link to have Deep Cluster do the set-up instead. */
export function GettingStarted({ steps, done, required, slug }: { steps: Step[]; done: number; required: number; slug: string }) {
  const next = steps.find((s) => !s.done && !s.optional) ?? steps.find((s) => !s.done);
  return (
    <Card className="mb-5">
      <CardHeader title={`Getting started: ${done} of ${required} done`} description={<>From your data to your first Weekly Briefing. Rather not do it yourself? <Link href={`/${slug}/settings/access`} className="text-brand hover:underline">Have Deep Cluster set it up</Link> — it is included.</>} />
      <ol className="divide-y divide-border">
        {steps.map((s) => (
          <li key={s.key} className={cn("flex items-start gap-3 px-4 py-3", s === next && "bg-brand/5")}>
            {s.done ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-good" aria-label="Done" /> : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-label="To do" />}
            <div className="min-w-0 flex-1">
              <p className={cn("text-sm font-medium", s.done && "text-muted line-through")}>{s.title}{s.optional && <span className="ml-2 text-xs font-normal text-muted">optional</span>}</p>
              {!s.done && <p className="text-xs text-muted">{s.detail}</p>}
            </div>
            {!s.done && <Link href={s.href} className={cn("shrink-0 text-sm font-medium hover:underline", s === next ? "text-brand" : "text-muted")}>{s.cta} →</Link>}
          </li>
        ))}
      </ol>
    </Card>
  );
}
