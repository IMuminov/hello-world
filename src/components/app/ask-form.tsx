"use client";
/**
 * The question box. While the copilot works (often 10–30 seconds) the question shows above the box with a progress
 * note; when the answer is stored the action redirects to the conversation, which renders it.
 */
import { useActionState, useRef, useState } from "react";
import { Loader2, SendHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AskState } from "@/app/[org]/ask/actions";

export function AskForm({ action, suggestions = [], disabled, disabledReason, maxLength }: {
  action: (s: AskState, f: FormData) => Promise<AskState>;
  suggestions?: string[];
  disabled?: boolean;
  disabledReason?: string;
  maxLength: number;
}) {
  const [state, formAction, pending] = useActionState(action, null);
  const formRef = useRef<HTMLFormElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const [lastQuestion, setLastQuestion] = useState("");

  const ask = (q: string) => {
    if (!boxRef.current || !formRef.current) return;
    boxRef.current.value = q;
    formRef.current.requestSubmit();
  };

  return (
    <div className="space-y-3">
      {pending && (
        <div className="space-y-2" aria-live="polite">
          <div className="ml-auto w-fit max-w-[85%] rounded-lg bg-brand/10 px-3 py-2 text-sm">{lastQuestion}</div>
          <p className="flex items-center gap-2 text-sm text-muted"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Looking at your numbers. This usually takes 10 to 30 seconds.</p>
        </div>
      )}
      {!pending && suggestions.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button key={s} type="button" disabled={disabled} onClick={() => ask(s)} className="rounded-full border border-border bg-surface px-3 py-1 text-xs hover:bg-surface-2 disabled:opacity-50">
              {s}
            </button>
          ))}
        </div>
      )}
      <form
        ref={formRef}
        action={formAction}
        onSubmit={(e) => {
          const q = boxRef.current?.value.trim() ?? "";
          if (!q || pending) { e.preventDefault(); return; }
          setLastQuestion(q);
        }}
        className="flex items-end gap-2"
      >
        <label htmlFor="question" className="sr-only">Ask a question about your fleet</label>
        <textarea
          ref={boxRef}
          id="question"
          name="question"
          rows={2}
          maxLength={maxLength}
          required
          disabled={disabled || pending}
          defaultValue={state?.error ? state.question : ""}
          placeholder={disabled ? disabledReason : "Ask about revenue, costs, lanes, customers, trucks, drivers… e.g. Why did cost per mile go up in October?"}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); formRef.current?.requestSubmit(); }
          }}
          className="min-h-[2.75rem] flex-1 resize-y rounded-md border border-border bg-surface px-3 py-2 text-sm placeholder:text-muted focus-visible:outline-2 focus-visible:outline-brand disabled:opacity-60"
        />
        <Button type="submit" disabled={disabled || pending} aria-label="Ask">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <SendHorizontal className="h-4 w-4" aria-hidden />}
          <span className="hidden sm:inline">Ask</span>
        </Button>
      </form>
      {state?.error && !pending && <p role="alert" className="text-sm text-bad">{state.error}</p>}
    </div>
  );
}
