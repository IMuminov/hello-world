import { ExplorerPage } from "@/components/app/explorer-page";
import type { SP } from "@/lib/search-params";

export const metadata = { title: "Lanes" };

export default async function Page({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  return <ExplorerPage slug={(await params).org} dim="lane" searchParams={await searchParams} />;
}
