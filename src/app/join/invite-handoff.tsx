"use client";

import { useEffect, useRef } from "react";

import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function InviteHandoff({ invalid }: { invalid: boolean }) {
  const form = useRef<HTMLFormElement>(null);
  const secret = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const fragment = window.location.hash.slice(1);
    if (!fragment || !form.current || !secret.current) return;
    // Fragments never reach HTTP access logs. Remove the fragment from this
    // history entry before exchanging it for a short-lived HttpOnly cookie.
    window.history.replaceState(window.history.state, "", "/join");
    secret.current.value = fragment.length === 22 ? fragment : "invalid";
    form.current.requestSubmit();
  }, []);

  // Browsers without JavaScript cannot read a fragment. A normal HTML form
  // gives them the same POST-only handoff when the entire link is pasted.
  return (
    <form
      ref={form}
      action="/join/prepare"
      method="post"
      autoComplete="off"
      className="flex w-full max-w-sm flex-col gap-4"
    >
      <h1 className="font-heading text-xl font-semibold">
        Workspace invitation
      </h1>
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">
          This invite link is not valid. Ask the workspace owner for a fresh
          link.
        </p>
      ) : null}
      <input type="hidden" name="secret" ref={secret} />
      <Field>
        <FieldLabel htmlFor="invitation">Invitation link</FieldLabel>
        <Input
          id="invitation"
          name="link"
          maxLength={512}
          spellCheck={false}
          autoComplete="off"
        />
        <FieldDescription>
          If your invitation doesn’t open automatically, paste the full link
          here.
        </FieldDescription>
      </Field>
      <Button type="submit">Review invitation</Button>
    </form>
  );
}
