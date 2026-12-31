"use client";

import Image from "next/image";
import { useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

export function EditorPreview() {
  const [source, setSource] = useState(false);
  const mode = source ? "source" : "write";
  return (
    <figure aria-label="Editora preview" className="flex flex-col gap-3">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="text-muted-foreground">Editor preview</span>
        <ToggleGroup
          aria-label="Preview format"
          variant="outline"
          spacing={0}
          value={[mode]}
          onValueChange={([value]) => {
            if (value) setSource(value === "source");
          }}
        >
          <ToggleGroupItem value="write">Formatted</ToggleGroupItem>
          <ToggleGroupItem value="source">Markdown</ToggleGroupItem>
        </ToggleGroup>
      </figcaption>
      <div className="overflow-hidden rounded-xl border shadow-[var(--editor-canvas-shadow)]">
        {(["light", "dark"] as const).map((theme) => (
          <picture
            key={theme}
            className={
              theme === "light" ? "block dark:hidden" : "hidden dark:block"
            }
          >
            <source
              media="(max-width: 639px)"
              srcSet={`/editor/${mode}-small-${theme}.webp`}
            />
            <Image
              unoptimized
              width={1100}
              height={625}
              className="aspect-[390/680] h-auto w-full sm:aspect-[1100/625]"
              src={`/editor/${mode}-wide-${theme}.webp`}
              alt={
                source
                  ? "The night train in Markdown source view, showing heading, list and blockquote syntax."
                  : "June and Leo editing The night train together, with Leo’s cursor in the opening paragraph."
              }
            />
          </picture>
        ))}
      </div>
    </figure>
  );
}
