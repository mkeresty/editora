"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { getAuthPageHref, getSafeCallbackPath } from "@/lib/auth/redirects";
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
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
import { SocialSignInButtons } from "@/features/auth/social-sign-in-buttons";

export function SignUpForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    const provider = searchParams.get("oauth");
    if (
      !searchParams.has("error") ||
      !["github", "google"].includes(provider ?? "")
    ) {
      return null;
    }
    const providerName = provider === "github" ? "GitHub" : "Google";
    return `${providerName} sign-up did not complete. Please try again or use email.`;
  });

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);

    const formData = new FormData(event.currentTarget);
    const name = String(formData.get("name") ?? "").trim();
    const email = String(formData.get("email") ?? "");
    const password = String(formData.get("password") ?? "");

    try {
      // Read the provider response directly. The client adapter can throw on
      // a 422, which otherwise makes duplicate signup look like a network outage.
      const response = await fetch("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        setError(
          error.code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" ||
            error.code === "USER_ALREADY_EXISTS"
            ? "This email already has an account. Sign in with the method you originally used, such as Google."
            : typeof error.message === "string"
              ? error.message
              : "Could not create your account.",
        );
        return;
      }
      const next = getSafeCallbackPath(searchParams.get("next"));
      const result = await response.json();
      if (result.user?.emailVerified !== true) {
        router.replace(getAuthPageHref("/verify-email", next));
        return;
      }
      toast.success("Account created. Welcome to Editora.");
      router.replace(next);
      router.refresh();
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle>Create your account</CardTitle>
        <CardDescription>
          A workspace is created for you automatically.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {error ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </div>
        ) : null}
        <SocialSignInButtons />
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <Separator />
          </div>
          <span className="shrink-0 font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase">
            or email
          </span>
          <div className="min-w-0 flex-1">
            <Separator />
          </div>
        </div>
        <form method="post" id="sign-up-form" onSubmit={handleSubmit}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="name">Name</FieldLabel>
              <Input
                id="name"
                name="name"
                type="text"
                placeholder="Ada Lovelace"
                autoComplete="name"
                required
                autoFocus
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input
                id="email"
                name="email"
                type="email"
                placeholder="you@example.com"
                autoComplete="email"
                required
              />
            </Field>
            <Field data-invalid={error ? true : undefined}>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input
                id="password"
                name="password"
                type="password"
                placeholder="At least 8 characters"
                autoComplete="new-password"
                minLength={8}
                required
                aria-invalid={error ? true : undefined}
              />
              <FieldDescription>Minimum 8 characters.</FieldDescription>
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
      <CardFooter className="flex-col gap-3">
        <Button
          type="submit"
          form="sign-up-form"
          disabled={pending}
          className="w-full"
        >
          {pending ? <Spinner data-icon="inline-start" /> : null}
          Create account
        </Button>
        <p className="text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link
            href={getAuthPageHref("/sign-in", searchParams.get("next"))}
            className="font-medium underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </p>
      </CardFooter>
    </Card>
  );
}
