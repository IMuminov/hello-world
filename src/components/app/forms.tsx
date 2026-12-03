"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";

type State = { ok?: string; error?: string } | null;

/** A form bound to a server action that returns { ok | error }, with pending and result states. */
export function ActionForm({ action, children, submit, className }: { action: (s: State, f: FormData) => Promise<State>; children: React.ReactNode; submit: string; className?: string }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      {children}
      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : submit}</Button>
        {state?.ok && <span role="status" className="text-sm text-good">{state.ok}</span>}
        {state?.error && <span role="alert" className="text-sm text-bad">{state.error}</span>}
      </div>
    </form>
  );
}
