import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { ActionForm } from "@/components/app/forms";
import { can } from "@/lib/permissions";
import { listMembers } from "@/lib/team";
import { requireOrg } from "@/lib/tenant";
import { addMemberAction, changeRoleAction, removeMemberAction } from "../actions";

export const metadata = { title: "Team" };

const ROLE_HELP: Record<string, string> = {
  owner: "Everything, including billing and deleting the organisation",
  admin: "Connect data, edit the cost model, manage the team, see driver pay",
  member: "View everything except driver pay; update insights",
  viewer: "Read-only",
};

export default async function Team({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const ctx = await requireOrg(org);
  const members = await listMembers(ctx);
  const manage = can.manageTeam(ctx.role) && !ctx.org.isDemo;
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Members" description="Unlimited users on every plan." />
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted"><tr><th className="px-4 py-2">Name</th><th className="px-4 py-2">Email</th><th className="px-4 py-2">Role</th><th /></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.userId} className="border-t border-border">
                <td className="px-4 py-2">{m.name}</td>
                <td className="px-4 py-2 text-muted">{m.email}</td>
                <td className="px-4 py-2">
                  {manage && m.userId !== ctx.userId ? (
                    <form action={changeRoleAction.bind(null, org, m.userId)} className="flex gap-2">
                      <Select name="role" defaultValue={m.role}>{Object.keys(ROLE_HELP).map((r) => <option key={r}>{r}</option>)}</Select>
                      <Button size="sm" variant="secondary">Change</Button>
                    </form>
                  ) : <span className="capitalize">{m.role}</span>}
                </td>
                <td className="px-4 py-2 text-right">
                  {manage && m.userId !== ctx.userId && (
                    <form action={removeMemberAction.bind(null, org, m.userId)}><Button size="sm" variant="ghost">Remove</Button></form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <div className="space-y-5">
        {manage && (
          <Card>
            <CardHeader title="Add a member" />
            <CardBody>
              <ActionForm action={addMemberAction.bind(null, org)} submit="Add">
                <div className="space-y-3">
                  <Field label="Email"><Input name="email" type="email" required /></Field>
                  <Field label="Role"><Select name="role" defaultValue="member" className="w-full"><option>admin</option><option>member</option><option>viewer</option></Select></Field>
                </div>
              </ActionForm>
            </CardBody>
          </Card>
        )}
        <Card>
          <CardHeader title="Roles" />
          <CardBody className="space-y-2 text-sm">
            {Object.entries(ROLE_HELP).map(([r, h]) => <p key={r}><span className="font-medium capitalize">{r}:</span> <span className="text-muted">{h}</span></p>)}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
