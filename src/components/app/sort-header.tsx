import Link from "next/link";
import { cn } from "@/lib/utils";

/** A table heading that sorts by linking to the same page with another sort. */
export function SortHeader({ active, dir, href, right, title, className, children }: {
  active: boolean; dir: "asc" | "desc"; href: string; right?: boolean; title?: string; className?: string; children: React.ReactNode;
}) {
  return (
    <th className={cn("whitespace-nowrap px-2 py-2 font-medium", right && "text-right", className)} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined} title={title}>
      <Link href={href} className={cn("hover:text-text", active && "text-text")}>
        {children}{active ? (dir === "asc" ? " ↑" : " ↓") : ""}
      </Link>
    </th>
  );
}
