import { describe, expect, it } from "vitest";
import {
  parseBlogArticle,
  parseBlogPostBody,
  parseLegalDocumentBody,
} from "@/lib/content/structured-text";

describe("structured text parsing", () => {
  it("removes a duplicate article title and preserves semantic content blocks", () => {
    const blocks = parseBlogPostBody(
      `# A useful article

Opening paragraph.

## First section

- One point
- Another point

1. First step
2. Second step`,
      "A useful article"
    );

    expect(blocks).toEqual([
      { type: "paragraph", text: "Opening paragraph." },
      { type: "heading", level: 2, text: "First section" },
      { type: "unordered-list", items: ["One point", "Another point"] },
      { type: "ordered-list", items: ["First step", "Second step"] },
    ]);
  });

  it("turns numbered legal sections and bullets into semantic blocks", () => {
    expect(
      parseLegalDocumentBody(`1. About these terms

This is the introduction.

- First responsibility
- Second responsibility`)
    ).toEqual([
      { type: "heading", level: 2, text: "1. About these terms" },
      { type: "paragraph", text: "This is the introduction." },
      {
        type: "unordered-list",
        items: ["First responsibility", "Second responsibility"],
      },
    ]);
  });
});

it.each(["## The science behind this article", "### References:", "## Sources"])(
  "keeps %s and consecutive citations together after the conclusion",
  (heading) => {
    const { body, references } = parseBlogArticle(
      "Conclusion\n" + heading + "\nOne (2020)\nTwo (2021)\n\nPhoto credit",
      "Title"
    );
    expect(body).toEqual([{ type: "paragraph", text: "Conclusion" }]);
    expect(references).toMatchObject([
      { type: "heading" },
      { text: "One (2020)" },
      { text: "Two (2021)" },
      { text: "Photo credit" },
    ]);
  }
);
it("keeps an article without a bibliography intact", () => {
  expect(parseBlogArticle("## Training\nConclusion", "Title").references).toEqual([]);
});
