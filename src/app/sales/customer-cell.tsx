"use client";

import { useState, useTransition } from "react";
import { updateSaleCustomer } from "./actions";

export function CustomerCell({ saleId, customer }: { saleId: number; customer: string | null }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(customer ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function save() {
    setEditing(false);
    const trimmed = value.trim();
    if (trimmed === (customer ?? "")) return;
    setError(null);
    startTransition(async () => {
      const result = await updateSaleCustomer(saleId, trimmed || null);
      if ("error" in result) {
        // e.g. clearing the customer of an unpaid sale - put the name back.
        setValue(customer ?? "");
        setError(result.error);
      }
    });
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={value}
        disabled={pending}
        aria-label="Customer"
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") {
            setValue(customer ?? "");
            setEditing(false);
          }
        }}
        className="w-full rounded border border-border bg-surface px-2 py-1 text-sm outline-none focus:border-accent"
      />
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setEditing(true);
        }}
        className="w-full rounded px-2 py-1 text-left hover:bg-surface-alt"
        title="Click to edit"
      >
        {value || "—"}
      </button>
      {error && (
        <span role="alert" className="block px-2 text-xs text-danger">
          {error}
        </span>
      )}
    </>
  );
}
