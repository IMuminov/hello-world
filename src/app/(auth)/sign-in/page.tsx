import { Suspense } from "react";
import { AuthForm } from "@/components/app/auth-form";
import { enabledSocialProviders } from "@/lib/auth";

export const metadata = { title: "Sign in" };
export default function Page() {
  return <Suspense><AuthForm mode="sign-in" social={enabledSocialProviders} /></Suspense>;
}
