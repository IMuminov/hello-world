import { PageHeader } from "@/components/ui/card";
import { SettingsTabs } from "./tabs";

export default async function SettingsLayout({ children, params }: { children: React.ReactNode; params: Promise<{ org: string }> }) {
  const { org } = await params;
  return (
    <div>
      <PageHeader title="Settings" />
      <SettingsTabs slug={org} />
      <div className="mt-5">{children}</div>
    </div>
  );
}
