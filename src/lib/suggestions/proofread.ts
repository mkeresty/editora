// Deliberately small English prose rules. Only offer changes for human review.
const spellings: Record<string, string> = {
  teh: "the",
  adn: "and",
  recieve: "receive",
  seperate: "separate",
  occured: "occurred",
  wierd: "weird",
  definately: "definitely",
};

export function proofread(text: string) {
  // Avoid editing addresses, paths, inline code and dotted identifiers.
  return text
    .split(/(\S*[@/\x60\\]\S*|\S*\w\.\w\S*)/u)
    .map((part, index) => {
      if (index % 2) return part;
      return part
        .replace(
          /(?<![\p{L}\p{N}_'-])[A-Za-z]+(?![\p{L}\p{N}_'-])/gu,
          (word) => {
            const lower = word.toLowerCase();
            if (!Object.hasOwn(spellings, lower)) return word;
            const fixed = spellings[lower];
            if (word === lower) return fixed;
            if (word === word[0].toUpperCase() + lower.slice(1))
              return fixed[0].toUpperCase() + fixed.slice(1);
            return word;
          },
        )
        .replace(/\b(the|and|of|in|to|for|with|from|on)(?: +\1)+\b/gi, "$1")
        .replace(/([A-Za-z]) +([,.;!?])/g, "$1$2")
        .replace(/([A-Za-z])([,;!?])(?=[A-Za-z])/g, "$1$2 ");
    })
    .join("");
}
