"use client";

import { useRef, useState, useTransition } from "react";
import { createProduct, setProductActive, type ProductFormResult } from "./actions";
import { DuplicateWarning, type DuplicateWarningData } from "./duplicate-warning";

type Category = { id: number; name: string };

const INPUT =
  "rounded-lg border border-border bg-bg px-3 py-2 text-sm outline-none transition-standard focus:border-accent";

export function AddProductForm({ categories }: { categories: Category[] }) {
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [warning, setWarning] = useState<DuplicateWarningData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handle(result: ProductFormResult) {
    if ("error" in result) {
      setError(result.error);
    } else if ("warning" in result) {
      setWarning(result.warning);
    } else {
      formRef.current?.reset();
      setWarning(null);
    }
  }

  function submit(confirmedName?: string) {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    if (confirmedName) data.set("confirmedName", confirmedName);
    setError(null);
    startTransition(async () => {
      try {
        handle(await createProduct(data));
      } catch {
        setError("Something went wrong. Please try again.");
      }
    });
  }

  function reactivate(id: number) {
    const data = new FormData();
    data.set("id", String(id));
    data.set("active", "true");
    setError(null);
    startTransition(async () => {
      try {
        await setProductActive(data);
        formRef.current?.reset();
        setWarning(null);
      } catch {
        setError("Couldn't reactivate that product. Reload the page and try again.");
      }
    });
  }

  return (
    <form
      ref={formRef}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="grid grid-cols-1 gap-3 sm:grid-cols-4"
    >
      <input
        ref={nameRef}
        name="name"
        placeholder="Product name"
        aria-label="Product name"
        required
        onChange={() => warning && setWarning(null)}
        className={`${INPUT} sm:col-span-2`}
      />
      <select name="categoryId" aria-label="Category" required className={INPUT}>
        <option value="">Category…</option>
        {categories.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <button
        disabled={isPending || warning !== null}
        className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-accent-ink transition-standard hover:opacity-90 disabled:opacity-50"
      >
        Add product
      </button>
      <input name="notes" placeholder="Notes (optional)" aria-label="Notes" className={`${INPUT} sm:col-span-4`} />
      {(warning || error) && (
        <div className="sm:col-span-4">
          {error && (
            <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
              {error}
            </p>
          )}
          {warning && (
            <DuplicateWarning
              warning={warning}
              confirmLabel="Add anyway"
              pending={isPending}
              onConfirm={() => submit(warning.name)}
              onCancel={() => {
                setWarning(null);
                nameRef.current?.focus();
                nameRef.current?.select();
              }}
              onReactivate={reactivate}
            />
          )}
        </div>
      )}
    </form>
  );
}
