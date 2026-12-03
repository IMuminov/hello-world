import { PageHeader } from "@/components/ui/card";
import { requireOrg } from "@/lib/tenant";

export default async function Overview({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const ctx = await requireOrg(org);
  return <PageHeader title="Overview" description={`${ctx.org.name}`} />;
}
