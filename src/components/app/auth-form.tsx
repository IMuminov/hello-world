"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export function AuthForm({ mode, social }: { mode: "sign-in" | "sign-up"; social: string[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || (params.get("demo") ? "/app?demo=1" : "/app");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    const password = String(f.get("password"));
    const res =
      mode === "sign-up"
        ? await authClient.signUp.email({ email, password, name: String(f.get("name")) })
        : await authClient.signIn.email({ email, password });
    setBusy(false);
    if (res.error) setError(res.error.message ?? "Something went wrong");
    else router.push(next);
  }

  return (
    <div>
      <h1 className="text-lg font-semibold">{mode === "sign-up" ? "Create your account" : "Sign in"}</h1>
      <p className="mt-1 text-sm text-muted">{mode === "sign-up" ? "Three months free. No credit card." : "Welcome back."}</p>
      <form onSubmit={onSubmit} className="mt-5 space-y-3">
        {mode === "sign-up" && <Field label="Your name"><Input name="name" required autoComplete="name" /></Field>}
        <Field label="Work email"><Input name="email" type="email" required autoComplete="email" /></Field>
        <Field label="Password" hint={mode === "sign-up" ? "At least 10 characters." : undefined}>
          <Input name="password" type="password" required minLength={mode === "sign-up" ? 10 : undefined} autoComplete={mode === "sign-up" ? "new-password" : "current-password"} />
        </Field>
        {error && <p role="alert" className="text-sm text-bad">{error}</p>}
        {mode === "sign-up" && (
          <p className="text-xs text-muted">
            By creating an account you agree to the <Link className="text-brand" href="/terms" target="_blank">Terms of Service</Link> and
            the <Link className="text-brand" href="/privacy" target="_blank">Privacy Policy</Link>.
          </p>
        )}
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Please wait…" : mode === "sign-up" ? "Create account" : "Sign in"}</Button>
      </form>
      {social.length > 0 && (
        <div className="mt-4 space-y-2">
          {social.map((p) => (
            <Button key={p} variant="secondary" className="w-full" onClick={() => authClient.signIn.social({ provider: p as "google", callbackURL: next })}>
              Continue with {p === "google" ? "Google" : "Microsoft"}
            </Button>
          ))}
        </div>
      )}
      <p className="mt-5 text-center text-sm text-muted">
        {mode === "sign-up" ? <>Already have an account? <Link className="text-brand" href="/sign-in">Sign in</Link></> : <>New to Deep Cluster? <Link className="text-brand" href="/sign-up">Create an account</Link></>}
      </p>
    </div>
  );
}
