"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { DISMISS_REASONS } from "@/insights/types";

type State = { ok?: string; error?: string } | null;
type Action = (s: State, f: FormData) => Promise<State>;

function Result({ state }: { state: State }) {
  if (state?.ok) return <p role="status" className="text-sm text-good">{state.ok}</p>;
  if (state?.error) return <p role="alert" className="text-sm text-bad">{state.error}</p>;
  return null;
}

/** Acknowledge, mark done, reopen, or dismiss with a reason. Each button submits its own status. */
export function InsightStatusControls({ action, status, disabled }: { action: Action; status: string; disabled?: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  if (disabled) return <p className="text-sm text-muted">{disabled}</p>;
  return (
    <div className="space-y-3">
      <form action={formAction} className="flex flex-wrap gap-2">
        {status !== "acknowledged" && status !== "done" && <Button type="submit" name="status" value="acknowledged" variant="secondary" size="sm" disabled={pending}>Acknowledge</Button>}
        {status !== "done" && <Button type="submit" name="status" value="done" size="sm" disabled={pending}>Mark done</Button>}
        {status !== "open" && <Button type="submit" name="status" value="open" variant="secondary" size="sm" disabled={pending}>Reopen</Button>}
      </form>
      {status !== "dismissed" && (
        <details className="rounded-md border border-border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Dismiss…</summary>
          <form action={formAction} className="mt-3 space-y-2">
            <input type="hidden" name="status" value="dismissed" />
            <fieldset className="space-y-1">
              <legend className="mb-1 text-xs text-muted">Why? &ldquo;Too small&rdquo; and &ldquo;Not a problem&rdquo; make this kind of finding less sensitive for your company.</legend>
              {DISMISS_REASONS.map((r) => (
                <label key={r.code} className="flex items-center gap-2">
                  <input type="radio" name="reason" value={r.code} required /> {r.label}
                </label>
              ))}
            </fieldset>
            <label className="block">
              <span className="text-xs text-muted">Note (optional, required for Other)</span>
              <textarea name="note" rows={2} maxLength={500} className="mt-1 w-full rounded-md border border-border bg-surface px-2 py-1 text-sm" />
            </label>
            <Button type="submit" variant="danger" size="sm" disabled={pending}>Dismiss</Button>
          </form>
        </details>
      )}
      <Result state={state} />
    </div>
  );
}

/** A single button bound to a server action, with its result shown beside it. */
export function ActionButton({ action, label, pendingLabel }: { action: (s: State) => Promise<State>; label: string; pendingLabel: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className="flex items-center gap-3">
      <Result state={state} />
      <Button type="submit" variant="secondary" size="sm" disabled={pending}>{pending ? pendingLabel : label}</Button>
    </form>
  );
}
