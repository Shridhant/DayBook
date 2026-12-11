"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { adminFetch, useMutation } from "./admin-kit";

/** The studio's private notes about a customer (preferences, what to remember next time). */
export function CustomerNotes({ customerId, initial, maxLength }: { customerId: string; initial: string; maxLength: number }) {
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState(initial);
  const { run, busy } = useMutation();
  const dirty = text.trim() !== saved.trim();

  async function save() {
    const ok = await run(
      () => adminFetch<{ notes: string | null }>(`/api/admin/customers/${customerId}`, { method: "PATCH", body: { notes: text } }),
      "Notes saved",
    );
    if (ok) setSaved(text.trim());
  }

  return (
    <div className="space-y-2">
      <Textarea
        aria-label="Notes"
        rows={4}
        maxLength={maxLength}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Likes almond shape, prefers nude shades, always on time…"
      />
      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px] text-muted">Only the studio team sees these.</p>
        <div className="flex gap-1.5">
          {dirty && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setText(saved)}>
              Undo
            </Button>
          )}
          <Button size="sm" variant="primary" disabled={!dirty || busy} onClick={save}>
            {busy ? "Saving…" : "Save notes"}
          </Button>
        </div>
      </div>
    </div>
  );
}
