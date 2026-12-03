import { Suspense } from "react";
import { AuthForm } from "@/components/app/auth-form";
import { enabledSocialProviders } from "@/lib/auth";

export const metadata = { title: "Create account" };
export default function Page() {
  return <Suspense><AuthForm mode="sign-up" social={enabledSocialProviders} /></Suspense>;
}
