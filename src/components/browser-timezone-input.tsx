"use client";

import { useEffect, useRef } from "react";

// Hidden form field carrying the visitor's IANA timezone (e.g. "Asia/Manila"),
// so a new business starts with the owner's real timezone. Filled after
// hydration by writing to the DOM node directly: the server can't know the
// browser's zone, and rendering it would cause a hydration mismatch. If it's
// empty (no JS yet), the server falls back to DEFAULT_TIMEZONE and the owner
// can change it in Settings.
export function BrowserTimezoneInput() {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.value = Intl.DateTimeFormat().resolvedOptions().timeZone;
    }
  }, []);

  return <input ref={ref} type="hidden" name="timezone" defaultValue="" />;
}
