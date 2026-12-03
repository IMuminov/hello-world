import Link from "next/link";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { ActionForm } from "@/components/app/forms";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { fmtDate } from "@/lib/format";
import { deleteOrgAction, updateOrgAction } from "../actions";

export const metadata = { title: "Organisation" };

export default async function OrgSettings({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const ctx = await requireOrg(org);
  const o = ctx.org;
  const editable = can.manageOrganization(ctx.role) && !o.isDemo;
  const exportable = can.grantOperatorAccess(ctx.role) && (!o.isDemo || ctx.isOperator);
  const deletable = can.manageOrganization(ctx.role) && !o.isDemo && !ctx.viaOperatorGrant;
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Company details" />
        <CardBody>
          <ActionForm action={updateOrgAction.bind(null, org)} submit="Save">
            <fieldset disabled={!editable} className="grid gap-3 sm:grid-cols-2">
              <Field label="Company name"><Input name="name" defaultValue={o.name} required /></Field>
              <Field label="Time zone"><Input name="timeZone" defaultValue={o.timeZone} /></Field>
              <Field label="USDOT number"><Input name="dotNumber" defaultValue={o.dotNumber ?? ""} /></Field>
              <Field label="MC number"><Input name="mcNumber" defaultValue={o.mcNumber ?? ""} /></Field>
            </fieldset>
          </ActionForm>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Plan" />
        <CardBody className="space-y-2 text-sm">
          <p><span className="font-medium capitalize">{o.plan === "pilot" ? "Free pilot" : o.plan}</span></p>
          {o.plan === "pilot" && o.pilotEndsAt && <p className="text-muted">Free until {fmtDate(o.pilotEndsAt)}. Every feature and support are included during the pilot.</p>}
          <p><Link href={`/${org}/settings/billing`} className="text-brand hover:underline">Plans and billing →</Link></p>
          <p className="text-muted">Scheduled file-drop addresses are created per system under <Link href={`/${org}/data/connections`} className="text-brand hover:underline">Data → Connections</Link>.</p>
        </CardBody>
      </Card>
      <Card className="lg:col-span-3">
        <CardHeader title="Your data" description="It is yours: take a full copy at any time, or delete the company and everything in it." />
        <CardBody className="grid gap-6 text-sm md:grid-cols-2">
          <div>
            <p className="font-medium">Export everything</p>
            <p className="mt-1 text-muted">A ZIP with one CSV per table: loads, stops, charges, fuel, ELD days, trucks, drivers, customers, insights, briefings, the activity log and the raw rows of every import. Stored API keys are not included.</p>
            {exportable ? <a href={`/${org}/settings/export`} className="mt-3 inline-block font-medium text-brand hover:underline">Download all data (.zip)</a> : <p className="mt-3 text-muted">Owners and admins can export.</p>}
          </div>
          <div>
            <p className="font-medium text-bad">Delete the company</p>
            <p className="mt-1 text-muted">Deletes {o.name} and all of its data now, and cancels any subscription. This cannot be undone; export first if you may need the data. Your user account stays.</p>
            {deletable ? (
              <ActionForm action={deleteOrgAction.bind(null, org)} submit="Delete permanently" pendingLabel="Deleting…" className="mt-3">
                <Field label={`Type “${o.name}” to confirm`}><Input name="confirm" autoComplete="off" required /></Field>
              </ActionForm>
            ) : <p className="mt-3 text-muted">{o.isDemo ? "The demo account cannot be deleted." : "Only an owner can delete the company."}</p>}
          </div>
        </CardBody>
      </Card>
    </div>
  );
}
