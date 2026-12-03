import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { ActionForm } from "@/components/app/forms";
import { can } from "@/lib/permissions";
import { requireOrg } from "@/lib/tenant";
import { fmtDate } from "@/lib/format";
import { updateOrgAction } from "../actions";

export const metadata = { title: "Organisation" };

export default async function OrgSettings({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const ctx = await requireOrg(org);
  const o = ctx.org;
  const editable = can.manageOrganization(ctx.role) && !o.isDemo;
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
          {o.pilotEndsAt && <p className="text-muted">Free until {fmtDate(o.pilotEndsAt)}. Every feature and support are included during the pilot.</p>}
          <p className="text-muted">Scheduled file-drop address: <span className="font-mono text-xs text-text">import+{o.inboundToken}@inbound.deepcluster.app</span></p>
        </CardBody>
      </Card>
    </div>
  );
}
