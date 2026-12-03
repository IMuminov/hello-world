/**
 * Margin waterfall (PLAN.md 5.3): revenue → fuel → driver pay → tolls → maintenance and tires → contribution →
 * fixed cost → net margin, and optionally on to round-trip margin. Floating bars drawn with plain HTML so it renders
 * on the server and prints; every step also shows its amount and per-mile figure as text, so the bars are never the
 * only way to read it. Costs are orange with a minus sign, totals are blue, matching the app's colour-blind-safe pair.
 */
import { Badge } from "@/components/ui/badge";
import { fmtMoney, fmtPerMile } from "@/lib/format";
import { cn } from "@/lib/utils";

type V = Record<string, number | null | undefined>;
/** `miles` overrides the per-mile divisor (round-trip figures are per loaded mile plus empty miles after delivery). */
type Step = { label: string; amount: number; kind: "start" | "cost" | "credit" | "total"; note?: string; estimated?: boolean; miles?: number };

export function marginSteps(v: V, opts: { hideDriverPay?: boolean; roundTrip?: boolean; estimated?: Partial<Record<"fuel" | "driver" | "maintenance", boolean>> } = {}): Step[] {
  const n = (k: string) => Number(v[k] ?? 0);
  const steps: Step[] = [{ label: "Revenue", amount: n("revenue"), kind: "start", note: "Linehaul, fuel surcharge and accessorials" }];
  if (opts.hideDriverPay) {
    steps.push({ label: "Fuel, driver pay, tolls, maintenance", amount: n("variable_cost"), kind: "cost", note: "Driver pay is shown only to admins and owners", estimated: true });
  } else {
    steps.push(
      { label: "Fuel", amount: n("fuel_cost"), kind: "cost", estimated: opts.estimated?.fuel },
      { label: "Driver pay", amount: n("driver_pay"), kind: "cost", note: "Including benefits and payroll taxes", estimated: opts.estimated?.driver },
      { label: "Tolls", amount: n("tolls"), kind: "cost" },
      { label: "Maintenance and tires", amount: n("maintenance"), kind: "cost", estimated: opts.estimated?.maintenance },
    );
  }
  steps.push(
    { label: "Contribution margin", amount: n("contribution"), kind: "total" },
    { label: "Fixed cost", amount: n("fixed_cost"), kind: "cost", note: "Truck payments, insurance, permits and overhead per truck-day", estimated: true },
    { label: "Net margin", amount: n("net_margin"), kind: "total" },
  );
  if (opts.roundTrip) {
    steps.push(
      { label: "Add back: reaching the pickup", amount: n("reposition_in"), kind: "credit", note: "Empty miles and waiting before pickup, already in net margin" },
      { label: "Getting to the next load", amount: n("reposition_out"), kind: "cost", note: "Empty miles and waiting after delivery" },
      { label: "Round-trip margin", amount: n("net_margin") + n("reposition_in") - n("reposition_out"), kind: "total", miles: n("loaded_miles") + n("next_empty_miles"), note: "Per mile: loaded miles plus empty miles after delivery" },
    );
  }
  return steps;
}

export function Waterfall({ steps, miles, caption }: { steps: Step[]; miles: number | null | undefined; caption?: string }) {
  // Running position of each bar.
  const bars: (Step & { from: number; to: number })[] = [];
  for (const s of steps) {
    const level = bars.at(-1)?.to ?? 0;
    if (s.kind === "start" || s.kind === "total") bars.push({ ...s, from: 0, to: s.amount });
    else if (s.kind === "cost") bars.push({ ...s, from: level, to: level - s.amount });
    else bars.push({ ...s, from: level, to: level + s.amount });
  }
  const lo = Math.min(0, ...bars.map((b) => Math.min(b.from, b.to)));
  const hi = Math.max(1, ...bars.map((b) => Math.max(b.from, b.to)));
  const pos = (x: number) => ((x - lo) / (hi - lo)) * 100;
  const signed = (c: number) => (c < 0 ? `−${fmtMoney(-c)}` : fmtMoney(c));
  const perMile = (c: number, m = miles) => (m ? (c < 0 ? `−${fmtPerMile(-c / m)}` : fmtPerMile(c / m)) : "—");

  return (
    <figure>
      <table className="w-full text-sm">
        {caption && <caption className="mb-2 text-left text-xs text-muted">{caption}</caption>}
        <thead className="sr-only"><tr><th>Step</th><th>Bar</th><th>Amount</th><th>Per mile</th></tr></thead>
        <tbody>
          {bars.map((b) => {
            const left = pos(Math.min(b.from, b.to));
            const width = Math.max(0.4, Math.abs(pos(b.to) - pos(b.from)));
            const amount = b.kind === "cost" ? -b.amount : b.amount;
            return (
              <tr key={b.label} className={cn(b.kind === "total" && "border-t border-border font-medium")}>
                <td className="w-56 py-1 pr-3 align-top">
                  <span className="flex flex-wrap items-center gap-1">{b.label}{b.estimated && <Badge tone="warn" className="py-0 text-[10px]">est.</Badge>}</span>
                  {b.note && <span className="block text-[11px] font-normal text-muted">{b.note}</span>}
                </td>
                <td className="py-1 align-middle" aria-hidden>
                  <div className="relative h-4 rounded-sm bg-surface-2/60">
                    {lo < 0 && <div className="absolute inset-y-0 w-px bg-muted/60" style={{ left: `${pos(0)}%` }} />}
                    <div
                      className={cn("absolute inset-y-0.5 rounded-sm", b.kind === "cost" ? "bg-bad/70" : b.kind === "credit" ? "bg-good/40" : amount < 0 ? "bg-bad" : "bg-good")}
                      style={{ left: `${left}%`, width: `${width}%` }}
                    />
                  </div>
                </td>
                <td className={cn("num w-28 whitespace-nowrap py-1 pl-3 text-right align-top", b.kind === "total" && amount < 0 && "text-bad")}>{b.kind === "cost" ? `−${fmtMoney(b.amount)}` : b.kind === "credit" ? `+${fmtMoney(b.amount)}` : signed(b.amount)}</td>
                <td className={cn("num w-24 whitespace-nowrap py-1 pl-3 text-right align-top text-muted", b.kind === "total" && amount < 0 && "text-bad")}>{perMile(amount, b.miles ?? miles)}/mi</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </figure>
  );
}
