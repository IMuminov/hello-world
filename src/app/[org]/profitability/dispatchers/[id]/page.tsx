import { EntityPage } from "@/components/app/entity-page";
import type { SP } from "@/lib/search-params";

export default async function Page({ params, searchParams }: { params: Promise<{ org: string; id: string }>; searchParams: Promise<SP> }) {
  const { org, id } = await params;
  return <EntityPage slug={org} dim="dispatcher" rawId={id} searchParams={await searchParams} />;
}
