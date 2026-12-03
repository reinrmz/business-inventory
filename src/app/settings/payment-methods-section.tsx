"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addMethod, renameMethod, setMethodActive, type SettingsResult } from "./actions";

type Method = { id: number; name: string; active: boolean };

function MethodRow({ method, run }: { method: Method; run: (fn: () => Promise<SettingsResult>) => void }) {
  const [name, setName] = useState(method.name);
  const changed = name.trim() !== method.name;

  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <input
        value={name}
        aria-label={`Name of payment method ${method.name}`}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && changed) run(() => renameMethod(method.id, name));
          if (e.key === "Escape") setName(method.name);
        }}
        className={`min-w-[10rem] flex-1 rounded-lg border border-border bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent ${
          method.active ? "" : "text-ink-muted"
        }`}
      />
      {!method.active && <span className="text-xs text-ink-muted">Archived</span>}
      {changed && (
        <button
          type="button"
          onClick={() => run(() => renameMethod(method.id, name))}
          className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-ink"
        >
          Save
        </button>
      )}
      <button
        type="button"
        onClick={() => run(() => setMethodActive(method.id, !method.active))}
        className="text-xs text-ink-muted underline decoration-border underline-offset-2 hover:text-ink"
      >
        {method.active ? "Archive" : "Restore"}
      </button>
    </li>
  );
}

export function PaymentMethodsSection({ methods }: { methods: Method[] }) {
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const router = useRouter();

  function run(fn: () => Promise<SettingsResult>, onOk?: () => void) {
    setError(null);
    startTransition(async () => {
      const result = await fn();
      if (result.error) {
        setError(result.error);
        return;
      }
      onOk?.();
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <div>
        <h2 className="font-display text-lg font-semibold">Payment methods</h2>
        <p className="mt-1 text-xs text-ink-muted">
          Offered when recording a paid sale. Archiving hides a method from new sales but keeps it on past
          ones. Renaming also renames it on past sales.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <ul className={`divide-y divide-border ${isPending ? "opacity-60" : ""}`}>
        {methods.map((m) => (
          // key includes the name so a successful rename resets the input
          <MethodRow key={`${m.id}:${m.name}:${m.active}`} method={m} run={(fn) => run(fn)} />
        ))}
      </ul>

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => addMethod(newName), () => setNewName(""));
        }}
      >
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          maxLength={40}
          placeholder="New method, e.g. Maya"
          aria-label="New payment method name"
          className="flex-1 rounded-lg border border-border bg-bg px-3 py-1.5 text-sm outline-none focus:border-accent"
        />
        <button
          disabled={isPending || !newName.trim()}
          className="rounded-lg bg-accent px-4 py-1.5 text-sm font-medium text-accent-ink disabled:opacity-50"
        >
          Add
        </button>
      </form>
    </div>
  );
}
