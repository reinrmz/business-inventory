"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

const OPTIONS = [
  { value: null, label: "All" },
  { value: "unpaid", label: "Unpaid" },
  { value: "overdue", label: "Overdue" },
] as const;

// Lives in the URL (?payment=unpaid|overdue) so it survives pagination and
// is forwarded to the CSV export, like the date range.
export function PaymentFilter({ overdueCount }: { overdueCount: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const current = searchParams.get("payment");

  function apply(value: string | null) {
    const params = new URLSearchParams(searchParams);
    if (value) params.set("payment", value);
    else params.delete("payment");
    params.delete("page");
    router.push(`${pathname}?${params.toString()}`);
  }

  return (
    <div className="flex gap-1.5" role="group" aria-label="Payment filter">
      {OPTIONS.map((o) => {
        const active = (current ?? null) === o.value;
        return (
          <button
            key={o.label}
            type="button"
            aria-pressed={active}
            onClick={() => apply(o.value)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-standard ${
              active
                ? "border-accent bg-accent/10 text-accent"
                : "border-border text-ink-muted hover:border-accent hover:text-accent"
            }`}
          >
            {o.label}
            {o.value === "overdue" && overdueCount > 0 && (
              <span className="ml-1.5 rounded-full bg-danger px-1.5 text-[10px] font-semibold text-white">
                {overdueCount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
