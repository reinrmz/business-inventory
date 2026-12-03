"use client";

import { useRef, useState, useTransition } from "react";
import { updateProduct } from "./actions";
import { DuplicateWarning, type DuplicateWarningData } from "./duplicate-warning";

type Category = { id: number; name: string };
type Product = { id: number; name: string; categoryId: number; notes: string | null };

const FIELD = "rounded border border-border bg-bg px-2 py-1 text-sm outline-none focus:border-accent";

export function EditProductForm({
  product,
  categories,
}: {
  product: Product;
  categories: Category[];
}) {
  const [editing, setEditing] = useState(false);
  const [warning, setWarning] = useState<DuplicateWarningData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  function close() {
    setEditing(false);
    setWarning(null);
    setError(null);
  }

  function submit(confirmedName?: string) {
    const form = formRef.current;
    if (!form) return;
    const data = new FormData(form);
    if (confirmedName) data.set("confirmedName", confirmedName);
    setError(null);
    startTransition(async () => {
      try {
        const result = await updateProduct(data);
        if ("error" in result) setError(result.error);
        else if ("warning" in result) setWarning(result.warning);
        else close();
      } catch {
        setError("Something went wrong. Please try again.");
      }
    });
  }

  if (!editing) {
    return (
      <button
        onClick={() => setEditing(true)}
        className="text-left font-medium transition-standard hover:text-accent"
        title="Click to edit"
      >
        {product.name}
      </button>
    );
  }

  return (
    <div className="space-y-2">
      <form
        ref={formRef}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input type="hidden" name="id" value={product.id} />
        <input
          ref={nameRef}
          name="name"
          aria-label="Product name"
          defaultValue={product.name}
          required
          onChange={() => warning && setWarning(null)}
          className={FIELD}
        />
        <select name="categoryId" aria-label="Category" defaultValue={product.categoryId} required className={FIELD}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={isPending || warning !== null}
          className="rounded bg-accent px-2 py-1 text-xs font-medium text-accent-ink disabled:opacity-50"
        >
          Save
        </button>
        <button type="button" onClick={close} className="text-xs text-ink-muted">
          Cancel
        </button>
      </form>
      {error && (
        <p role="alert" className="rounded bg-danger-soft px-2 py-1 text-xs text-danger">
          {error}
        </p>
      )}
      {warning && (
        <DuplicateWarning
          warning={warning}
          confirmLabel="Save anyway"
          pending={isPending}
          onConfirm={() => submit(warning.name)}
          onCancel={() => {
            setWarning(null);
            nameRef.current?.focus();
            nameRef.current?.select();
          }}
        />
      )}
    </div>
  );
}
