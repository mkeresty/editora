import { ArrowDownIcon } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { getAuth } from "@/lib/auth/server";
import { EditorPreview } from "./editor-preview";

export const dynamic = "force-dynamic";

const title = "Collaborative Markdown editor with two-way GitHub sync";
const description =
  "Write and comment together in real time. Sync Markdown files both ways with a GitHub folder. Try Editora’s open-source editor without signing up.";
const socialImage = {
  url: "https://editora.sh/brand/social.png",
  width: 1200,
  height: 630,
  type: "image/png",
  alt: "Editora — Write Markdown together. Two-way GitHub sync.",
};

export const metadata: Metadata = {
  robots: { index: true, follow: true, googleBot: { "max-image-preview": "large" } },
  title: { absolute: `${title} · Editora` },
  description,
  alternates: { canonical: "https://editora.sh/" },
  openGraph: {
    title: `Editora · ${title}`,
    description,
    url: "https://editora.sh/",
    siteName: "Editora",
    type: "website",
    images: [socialImage],
  },
  twitter: {
    card: "summary_large_image",
    title: `Editora · ${title}`,
    description,
    images: [socialImage],
  },
};

export default async function LandingPage() {
  const { data: session } = await getAuth().getSession();
  if (session?.user) redirect("/app");

  const requestHeaders = await headers();
  const allowAnalytics =
    requestHeaders.get("dnt") !== "1" && requestHeaders.get("sec-gpc") !== "1";

  return (
    <div className="mx-auto w-full max-w-[1180px] px-5 sm:px-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "WebApplication",
            name: "Editora",
            url: "https://editora.sh/",
            description,
            applicationCategory: "ProductivityApplication",
            operatingSystem: "Web",
            image: socialImage.url,
            license: "https://github.com/mkeresty/editora/blob/main/LICENSE",
            sameAs: "https://github.com/mkeresty/editora",
          }).replace(/</g, "\\u003c"),
        }}
      />
      <header className="flex h-18 items-center justify-between border-b sm:h-21">
        <Link
          href="/"
          className="flex items-center gap-2.5 font-heading text-2xl font-semibold tracking-tight"
          aria-label="Editora home"
        >
          <span
            aria-hidden="true"
            className="grid size-8 place-items-center rounded-full bg-primary text-xl font-normal text-primary-foreground"
          >
            E
          </span>
          Editora
        </Link>
        <nav
          className="flex items-center gap-3 text-sm sm:gap-6"
          aria-label="Main"
        >
          <a href="#github" className="hidden hover:underline sm:inline">
            GitHub sync
          </a>
          <ThemeToggle />
          <Link className="py-3 font-medium hover:underline" href="/sign-in">
            Sign in
          </Link>
        </nav>
      </header>

      <main>
        <section className="grid items-center gap-6 py-11 sm:py-16 lg:grid-cols-[1.45fr_1fr] lg:gap-14 lg:py-16">
          <h1 className="font-heading text-[clamp(2.25rem,12.5vw,4.875rem)] lg:text-[min(6.4vw,4.875rem)] leading-[1.01] tracking-[-0.05em]">
            Google Docs
            <br />
            for <em>Markdown.</em>
          </h1>
          <div className="flex max-w-lg flex-col items-start gap-6">
            <p className="text-lg leading-relaxed text-pretty">
              Write and comment together in real time. Connect a GitHub folder
              and Editora automatically syncs your Markdown files both ways.
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 sm:gap-x-5">
              <a className={buttonVariants({ size: "lg" })} href="#demo">
                Try without signing up
                <ArrowDownIcon data-icon="inline-end" />
              </a>
              <Link
                href="/sign-up"
                className="py-2 text-sm font-medium underline underline-offset-4"
              >
                Create a workspace
              </Link>
            </div>
          </div>
        </section>

        <EditorPreview allowAnalytics={allowAnalytics} />

        <section
          id="github"
          className="grid scroll-mt-6 gap-8 py-16 md:grid-cols-2 md:gap-14 md:py-24"
        >
          <div className="flex flex-col items-start gap-5">
            <h2 className="max-w-md font-heading text-4xl leading-[1.08] tracking-tight text-balance sm:text-5xl">
              Where do your files live?
            </h2>
            <a
              className="text-sm font-medium underline underline-offset-4"
              href="/demo/github-sync.mp4"
            >
              Watch two-way GitHub sync (22 seconds)
            </a>
          </div>
          <div className="flex flex-col gap-7 leading-relaxed">
            <div>
              <h3 className="mb-2 font-semibold">Shared workspace</h3>
              <p className="text-muted-foreground">
                Editora stores an encrypted copy for your team. Turn on sync and
                edits here become commits on GitHub. Push a change from your
                code editor and it appears here, too. Comments stay in Editora.
              </p>
            </div>
            <div>
              <h3 className="mb-2 font-semibold">GitHub only</h3>
              <p className="text-muted-foreground">
                Open a Markdown file in an unsynced folder. Drafts stay in your
                tab and saves go to GitHub. Editora processes the file without
                storing a workspace copy. This mode is for solo editing.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="flex flex-col items-start gap-3 border-t py-7 text-sm sm:flex-row sm:items-center sm:justify-between">
        <span className="font-heading text-xl">Editora</span>
        <span>
          <a
            href="https://github.com/mkeresty/editora"
            className="hover:underline"
          >
            Open source on GitHub
          </a>
          {" · "}
          <a
            href="https://github.com/mkeresty/editora/blob/main/LICENSE"
            className="hover:underline"
          >
            MIT License
          </a>
          {" · "}
          {/* Leave the public document and its analytics script behind.
              Soft navigation retains the homepage's index directive. */}
          <a href="/analytics" className="hover:underline">
            Analytics settings
          </a>
        </span>
        <a href="mailto:hello@editora.sh" className="hover:underline">
          hello@editora.sh
        </a>
      </footer>
    </div>
  );
}
