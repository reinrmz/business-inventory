"use client";

import type { SimilarProduct } from "@/lib/product-names";

export type DuplicateWarningData = { name: string; matches: SimilarProduct[] };

const LINK = "text-xs font-medium text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent";

/**
 * Shown when a product name looks like one that already exists. Advisory:
 * the owner can go ahead anyway, change the name, or - for a retired match -
 * bring the old product back instead of creating a second one.
 */
export function DuplicateWarning({
  warning,
  confirmLabel,
  pending,
  onConfirm,
  onCancel,
  onReactivate,
}: {
  warning: DuplicateWarningData;
  confirmLabel: string;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onReactivate?: (id: number) => void;
}) {
  return (
    <div role="alert" className="space-y-2 rounded-lg border border-gold/40 bg-gold-soft px-4 py-3 text-sm">
      <p>
        <span className="font-medium">&ldquo;{warning.name}&rdquo;</span> looks like{" "}
        {warning.matches.length === 1 ? "a product you already have" : "products you already have"}:
      </p>
      <ul className="space-y-1">
        {warning.matches.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{m.name}</span>
            <span className="text-xs text-ink-muted">{m.match === "strong" ? "same name" : "similar name"}</span>
            {!m.active && (
              <>
                <span className="rounded-full bg-surface-alt px-2 py-0.5 text-xs text-ink-muted">Retired</span>
                {onReactivate && (
                  <button type="button" disabled={pending} className={LINK} onClick={() => onReactivate(m.id)}>
                    Reactivate instead?
                  </button>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          disabled={pending}
          onClick={onConfirm}
          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink disabled:opacity-50"
        >
          {confirmLabel}
        </button>
        <button type="button" disabled={pending} onClick={onCancel} className="text-xs text-ink-muted hover:text-ink">
          Change the name
        </button>
      </div>
    </div>
  );
}
