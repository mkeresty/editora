import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { ThemeToggle } from "@/components/theme-toggle";
import { buttonVariants } from "@/components/ui/button";
import { getAuth } from "@/lib/auth/server";
import { EditorPreview } from "./editor-preview";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Write Markdown together · Editora",
  description:
    "Write and comment in real time with Editora. Sync a folder with GitHub or edit Markdown files without keeping a workspace copy.",
};

export default async function LandingPage() {
  const { data: session } = await getAuth().getSession();
  if (session?.user) redirect("/app");

  return (
    <div className="mx-auto w-full max-w-[1180px] px-5 sm:px-10">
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
          <h1 className="font-heading text-[clamp(2.25rem,11vw,4.875rem)] lg:text-[min(6.4vw,4.875rem)] leading-[1.01] tracking-[-0.05em]">
            Write Markdown
            <br />
            <em>together.</em>
          </h1>
          <div className="flex max-w-lg flex-col items-start gap-6">
            <p className="text-lg leading-relaxed text-pretty">
              Invite a teammate to edit and comment in real time. Connect a
              GitHub folder and your changes sync both ways.
            </p>
            <div className="flex flex-wrap items-center gap-5">
              <Link className={buttonVariants({ size: "lg" })} href="/sign-up">
                Start writing
                <ArrowRightIcon data-icon="inline-end" />
              </Link>
              <a
                href="#demo"
                className="py-2 text-sm font-medium underline underline-offset-4"
              >
                Try without signing up
              </a>
            </div>
          </div>
        </section>

        <EditorPreview />

        <section
          id="github"
          className="grid scroll-mt-6 gap-8 py-16 md:grid-cols-2 md:gap-14 md:py-24"
        >
          <h2 className="max-w-md font-heading text-4xl leading-[1.08] tracking-tight text-balance sm:text-5xl">
            Where do your files live?
          </h2>
          <div className="flex flex-col gap-7 leading-relaxed">
            <div>
              <h3 className="mb-2 font-semibold">Shared workspace</h3>
              <p className="text-muted-foreground">
                Editora saves an encrypted copy so your team can write together
                and review comments. Turn on GitHub sync to commit edits and
                pull in changes even when the tab is closed.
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

      <footer className="flex items-center justify-between border-t py-7 text-sm">
        <span className="font-heading text-xl">Editora</span>
        <a href="mailto:hello@editora.sh" className="hover:underline">
          hello@editora.sh
        </a>
      </footer>
    </div>
  );
}
