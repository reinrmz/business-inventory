"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { markSalePaid } from "./actions";

export function MarkPaid({
  saleId,
  methods,
}: {
  saleId: number;
  /** Active methods only. */
  methods: { id: number; name: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [methodId, setMethodId] = useState(methods[0]?.id ?? 0);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function confirm() {
    setError(null);
    startTransition(async () => {
      try {
        const result = await markSalePaid(saleId, methodId);
        if ("error" in result) {
          setError(result.error);
          return;
        }
        setOpen(false);
        router.refresh();
      } catch {
        setError("Couldn't mark it paid. Please try again.");
      }
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="block text-xs font-medium text-accent underline decoration-accent/40 underline-offset-2 hover:opacity-80"
      >
        Mark paid
      </button>
    );
  }

  return (
    <div className="mt-1 space-y-1">
      <div className="flex items-center gap-1">
        <select
          aria-label={`Payment method for sale ${saleId}`}
          value={methodId}
          onChange={(e) => setMethodId(Number(e.target.value))}
          className="rounded border border-border bg-bg px-1.5 py-1 text-xs outline-none focus:border-accent"
        >
          {methods.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={isPending || !methodId}
          onClick={confirm}
          className="rounded bg-accent px-2 py-1 text-xs font-medium text-accent-ink disabled:opacity-50"
        >
          {isPending ? "…" : "Paid"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          aria-label="Cancel"
          className="px-1 text-xs text-ink-muted hover:text-ink"
        >
          ×
        </button>
      </div>
      {error && (
        <span role="alert" className="block text-xs text-danger">
          {error}
        </span>
      )}
    </div>
  );
}
