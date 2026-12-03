"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { startOfMonth, startOfWeek, todayInZone } from "@/lib/timezone";

// Presets are calendar dates ("YYYY-MM-DD") counted from TODAY IN THE
// BUSINESS TIMEZONE. (Previously: browser-local midnight run through
// toISOString(), which in Manila shifted every preset back one day.)
const PRESETS: { label: string; from: (today: string) => string | null }[] = [
  { label: "Today", from: (today) => today },
  { label: "This week", from: (today) => startOfWeek(today) },
  { label: "This month", from: (today) => startOfMonth(today) },
  { label: "All time", from: () => null },
];

export function DateRangeFilter({ timeZone }: { timeZone: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";

  function applyParams(next: { from?: string | null; to?: string | null }) {
    const params = new URLSearchParams(searchParams);
    if (next.from !== undefined) {
      if (next.from) params.set("from", next.from);
      else params.delete("from");
    }
    if (next.to !== undefined) {
      if (next.to) params.set("to", next.to);
      else params.delete("to");
    }
    params.delete("page");
    router.push(`${pathname}?${params.toString()}`);
  }

  function applyPreset(preset: (typeof PRESETS)[number]) {
    applyParams({ from: preset.from(todayInZone(timeZone)), to: null });
  }

  function isPresetActive(preset: (typeof PRESETS)[number]) {
    if (to) return false;
    return from === (preset.from(todayInZone(timeZone)) ?? "");
  }

  const isCustomRange = !PRESETS.some(isPresetActive);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((preset) => {
          const active = isPresetActive(preset);
          return (
            <button
              key={preset.label}
              onClick={() => applyPreset(preset)}
              aria-pressed={active}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-standard ${
                active
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border text-ink-muted hover:border-accent hover:text-accent"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
      <div
        className={`flex items-center gap-2 rounded-lg px-1.5 py-0.5 ${
          isCustomRange && (from || to) ? "ring-1 ring-accent" : ""
        }`}
      >
        <input
          type="date"
          value={from}
          onChange={(e) => applyParams({ from: e.target.value })}
          className="rounded-lg border border-border bg-bg px-2 py-1.5 text-xs outline-none focus:border-accent"
        />
        <span className="text-xs text-ink-muted">to</span>
        <input
          type="date"
          value={to}
          onChange={(e) => applyParams({ to: e.target.value })}
          className="rounded-lg border border-border bg-bg px-2 py-1.5 text-xs outline-none focus:border-accent"
        />
      </div>
    </div>
  );
}
