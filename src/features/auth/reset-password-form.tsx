"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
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
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { authClient } from "@/lib/auth/client";
import { getAuthPageHref } from "@/lib/auth/redirects";

export function ResetPasswordForm() {
  const signIn = getAuthPageHref("/sign-in", useSearchParams().get("next"));
  const [email, setEmail] = useState("");
  const [stage, setStage] = useState<"request" | "reset" | "done">("request");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = stage === "request";

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (request) {
        const address = String(data.get("email")).trim();
        const { error } = await authClient.forgetPassword.emailOtp({
          email: address,
        });
        if (error && error.status !== 404) throw new Error();
        setEmail(address);
        setStage("reset");
      } else {
        const { error } = await authClient.emailOtp.resetPassword({
          email,
          otp: String(data.get("otp")).trim(),
          password: String(data.get("password")),
        });
        if (error) throw new Error();
        setStage("done");
        setEmail("");
      }
    } catch {
      setError(
        request
          ? "Unable to request a code. Please try again later."
          : "Could not reset your password. Check your code or request a new one.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle role="heading" aria-level={1}>
          {stage === "done" ? "Password updated" : "Reset password"}
        </CardTitle>
        <CardDescription className="break-words" role="status">
          {request ? (
            "Enter the email address you use for Editora."
          ) : stage === "reset" ? (
            <>
              If an account exists for <strong>{email}</strong>, check your
              inbox for a reset code.
            </>
          ) : (
            "Sign in with your new password to continue."
          )}
        </CardDescription>
      </CardHeader>
      {stage !== "done" && (
        <CardContent>
          <form method="post" onSubmit={submit} key={stage}>
            <FieldGroup>
              {request ? (
                <Field>
                  <FieldLabel htmlFor="reset-email">Email</FieldLabel>
                  <Input
                    id="reset-email"
                    type="email"
                    name="email"
                    defaultValue={email}
                    autoComplete="email"
                    required
                    autoFocus
                  />
                </Field>
              ) : (
                <>
                  <input
                    type="hidden"
                    name="email"
                    autoComplete="username"
                    value={email}
                  />
                  <Field>
                    <FieldLabel htmlFor="reset-code">Reset code</FieldLabel>
                    <Input
                      id="reset-code"
                      name="otp"
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      required
                      maxLength={20}
                      autoFocus
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="new-password">New password</FieldLabel>
                    <Input
                      id="new-password"
                      type="password"
                      name="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      maxLength={128}
                      placeholder="At least 8 characters"
                    />
                  </Field>
                </>
              )}
              {error && <FieldError role="alert">{error}</FieldError>}
              <Button type="submit" disabled={busy}>
                {busy && <Spinner data-icon="inline-start" />}
                {request ? "Send reset code" : "Reset password"}
              </Button>
              {!request && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setStage("request");
                    setError("");
                  }}
                >
                  Request another code
                </Button>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      )}
      <CardFooter>
        <Link
          className="text-sm font-medium underline-offset-4 hover:underline"
          href={signIn}
        >
          Back to sign in
        </Link>
      </CardFooter>
    </Card>
  );
}
