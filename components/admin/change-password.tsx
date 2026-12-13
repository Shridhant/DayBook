"use client";

import { KeyRound } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { Checkbox } from "@/components/ui/toggle";
import { Tooltip } from "@/components/ui/tooltip";

/** Same limits as Better Auth's `minPasswordLength` (lib/auth.ts) and the owner's reset (server/admin/schemas.ts). */
const PASSWORD_MIN = 10;
const PASSWORD_MAX = 128;

type Form = { current: string; next: string; confirm: string };
const EMPTY: Form = { current: "", next: "", confirm: "" };

/**
 * Anyone signed in (owner, front desk, artist) changes their own password. Better Auth checks the
 * current one, so an unlocked screen isn't enough to take over the account; other devices are
 * signed out and this one stays in. A forgotten password is still reset by the owner (Team logins).
 */
export function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const toast = useToast();
  const formId = useId();
  const [form, setForm] = useState<Form>(EMPTY);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tooShort = form.next.length > 0 && form.next.length < PASSWORD_MIN;
  const same = form.next.length > 0 && form.next === form.current;
  const mismatch = form.confirm.length > 0 && form.confirm !== form.next;
  const ready = form.current.length > 0 && form.next.length >= PASSWORD_MIN && form.next === form.confirm && !same;

  function setOpen(next: boolean) {
    if (busy) return;
    onOpenChange(next);
    if (!next) {
      setForm(EMPTY);
      setShow(false);
      setError(null);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    let message: string | null = null;
    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: form.current, newPassword: form.next, revokeOtherSessions: true }),
      });
      if (!response.ok) {
        const body: unknown = await response.json().catch(() => null);
        const code = body && typeof body === "object" && "code" in body ? String(body.code) : "";
        message =
          response.status === 429
            ? "Too many attempts. Wait a minute and try again."
            : response.status === 401
              ? "Your session has ended. Sign in again, then change your password."
              : code === "INVALID_PASSWORD"
                ? "Your current password isn't right."
                : "Couldn't change your password. Try again.";
      }
    } catch {
      message = "You seem to be offline. Check your connection and try again.";
    }
    setBusy(false);
    if (message) {
      setError(message);
      return;
    }
    onOpenChange(false);
    setForm(EMPTY);
    setShow(false);
    toast({ title: "Password changed", description: "You're still signed in here. Other devices were signed out.", tone: "success" });
  }

  const type = show ? "text" : "password";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent
        size="sm"
        title="Change password"
        description="You'll stay signed in here. Any other phone or computer using your login will be signed out."
        footer={
          <>
            <Button size="md" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button size="md" variant="primary" type="submit" form={formId} loading={busy} disabled={!ready}>
              Change password
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={onSubmit} noValidate className="space-y-4">
          <Field label="Current password">
            <Input
              type={type}
              autoComplete="current-password"
              maxLength={PASSWORD_MAX}
              value={form.current}
              onChange={(e) => setForm({ ...form, current: e.target.value })}
              autoFocus
            />
          </Field>
          <Field
            label="New password"
            hint={`At least ${PASSWORD_MIN} characters.`}
            error={tooShort ? `At least ${PASSWORD_MIN} characters.` : same ? "Choose a password different from your current one." : undefined}
          >
            <Input
              type={type}
              autoComplete="new-password"
              maxLength={PASSWORD_MAX}
              value={form.next}
              onChange={(e) => setForm({ ...form, next: e.target.value })}
            />
          </Field>
          <Field label="Confirm new password" error={mismatch ? "Doesn't match the new password." : undefined}>
            <Input
              type={type}
              autoComplete="new-password"
              maxLength={PASSWORD_MAX}
              value={form.confirm}
              onChange={(e) => setForm({ ...form, confirm: e.target.value })}
            />
          </Field>
          <label className="-mx-2 flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] hover:bg-hover">
            <Checkbox checked={show} onCheckedChange={(checked) => setShow(checked === true)} />
            Show passwords
          </label>
          {error && (
            <Alert size="app" tone="danger">
              {error}
            </Alert>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Icon button with its dialog, for the staff portal header. */
export function ChangePasswordButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Tooltip content="Change password">
        <Button variant="ghost" size="icon" onClick={() => setOpen(true)} aria-label="Change password">
          <KeyRound />
        </Button>
      </Tooltip>
      <ChangePasswordDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
