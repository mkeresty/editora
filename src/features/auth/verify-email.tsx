"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { authClient } from "@/lib/auth/client";

type Task = "send" | "verify" | "sign-out";

export function VerifyEmail({ email, conflict }: { email: string; conflict: boolean }) {
  const [pending, setPending] = useState<Task | null>(null);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(task: Task, code = "") {
    if (pending) return;
    setPending(task);
    setError(null);
    try {
      if (task === "sign-out") {
        const result = await authClient.signOut();
        if (result.error) throw new Error();
        window.location.replace("/sign-in");
      } else if (task === "send") {
        const result = await authClient.sendVerificationEmail({
          email,
          callbackURL: new URL("/verify-email", window.location.origin).href,
        });
        if (result.error) {
          setError(
            "Could not send a verification email. Try again or use another sign-in method.",
          );
          return;
        }
        setSent(true);
      } else {
        const result = await authClient.emailOtp.verifyEmail({ email, otp: code.trim() });
        if (result.error) throw new Error("Verification failed");
        window.location.reload();
      }
    } catch {
      setError(
        task === "verify"
          ? "This code could not be verified. Check the code or request a new one."
          : "Could not reach the sign-in service. Please try again.",
      );
    } finally {
      setPending(null);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle role="heading" aria-level={1}>
          {conflict ? "Use your original account" : "Verify your email"}
        </CardTitle>
        <CardDescription className="break-words">
          {conflict ? (
            "This email is linked to a different sign-in. Use the account you originally used to open your workspace."
          ) : (
            <>
              Confirm you own <strong>{email}</strong> before opening your existing workspace.
            </>
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          {sent && (
            <form
              method="post"
              onSubmit={(event) => {
                event.preventDefault();
                void run("verify", String(new FormData(event.currentTarget).get("code") ?? ""));
              }}
            >
              <FieldGroup>
                <p role="status">
                  Follow the link in your email. If you received a code, enter it here.
                </p>
                <Field data-invalid={Boolean(error)}>
                  <FieldLabel htmlFor="verification-code">Verification code</FieldLabel>
                  <Input
                    id="verification-code"
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={20}
                    required
                    aria-invalid={Boolean(error)}
                  />
                </Field>
                <Button type="submit" disabled={Boolean(pending)}>
                  {pending === "verify" && <Spinner data-icon="inline-start" />}
                  Verify code
                </Button>
              </FieldGroup>
            </form>
          )}
          {!conflict && (
            <Button
              variant={sent ? "outline" : "default"}
              disabled={Boolean(pending)}
              onClick={() => void run("send")}
            >
              {pending === "send" && <Spinner data-icon="inline-start" />}
              {sent ? "Resend verification email" : "Send verification email"}
            </Button>
          )}
          {error && <FieldError>{error}</FieldError>}
        </FieldGroup>
      </CardContent>
      <CardFooter>
        <Button
          variant="ghost"
          className="w-full"
          disabled={Boolean(pending)}
          onClick={() => void run("sign-out")}
        >
          {pending === "sign-out" && <Spinner data-icon="inline-start" />}
          Sign out
        </Button>
      </CardFooter>
    </Card>
  );
}
