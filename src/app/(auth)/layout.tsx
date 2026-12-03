import Link from "next/link";
import { Logo } from "@/components/app/logo";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <Link href="/" className="mb-8"><Logo className="text-lg" /></Link>
      <div className="w-full max-w-sm rounded-lg border border-border bg-surface p-6">{children}</div>
    </div>
  );
}
