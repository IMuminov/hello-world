import { Prose } from "@/components/site/prose";
import { SECURITY_PAGE as body } from "@/content/security";

export const metadata = { title: "Security", description: "How Deep Cluster keeps each carrier's revenue, pay and customer data separate, private and recoverable." };


export default function Security() {
  return (
    <article className="mx-auto max-w-3xl px-6 py-14">
      <h1 className="text-3xl font-semibold tracking-tight">Security and your data</h1>
      <div className="mt-8"><Prose source={body} /></div>
    </article>
  );
}
