"use client";
import { useActionState } from "react";
import { createOrgAction } from "./actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";

const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];

export function OnboardingForm() {
  const [state, action, pending] = useActionState(createOrgAction, null);
  return (
    <form action={action} className="space-y-4">
      <Field label="Company name"><Input name="name" required placeholder="Acme Freight LLC" /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="USDOT number" hint="Optional"><Input name="dotNumber" inputMode="numeric" /></Field>
        <Field label="MC number" hint="Optional"><Input name="mcNumber" /></Field>
      </div>
      <Field label="Main time zone">
        <Select name="timeZone" defaultValue="America/Chicago" className="w-full">
          {ZONES.map((z) => <option key={z} value={z}>{z.replace("America/", "").replace("_", " ")}</option>)}
        </Select>
      </Field>
      {state?.error && <p role="alert" className="text-sm text-bad">{state.error}</p>}
      <Button type="submit" className="w-full" disabled={pending}>{pending ? "Creating…" : "Start my free 3-month pilot"}</Button>
    </form>
  );
}
