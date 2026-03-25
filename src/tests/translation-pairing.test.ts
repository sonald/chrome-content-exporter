import { describe, expect, it } from "vitest";
import {
  mergeTranslationPair,
  pairAdjacentTranslations,
  type TranslationPairCandidate
} from "../content/translation-pairing";

interface Block extends TranslationPairCandidate {
  id: string;
}

function isTranslatable(block: Block): block is Block & TranslationPairCandidate {
  return block.kind === "heading" || block.kind === "paragraph" || block.kind === "quote";
}

describe("translation pairing", () => {
  it("pairs adjacent source and translation blocks", () => {
    const blocks: Block[] = [
      { id: "a", kind: "paragraph", text: "SQLite takes 0.09 ms for this query." },
      { id: "b", kind: "paragraph", text: "SQLite 对这个查询只需要 0.09 毫秒。" }
    ];

    const paired = pairAdjacentTranslations(blocks, {
      isTranslatable,
      mergePair: (current, next) => ({ ...mergeTranslationPair(current, next), id: current.id })
    });

    expect(paired).toHaveLength(1);
    expect(paired[0]?.translationText).toContain("SQLite 对这个查询");
  });

  it("keeps blocks separate when the second block is not a plausible translation", () => {
    const blocks: Block[] = [
      { id: "a", kind: "heading", level: 2, text: "Architecture" },
      { id: "b", kind: "paragraph", text: "This section introduces the main components." }
    ];

    const paired = pairAdjacentTranslations(blocks, {
      isTranslatable,
      mergePair: (current, next) => ({ ...mergeTranslationPair(current, next), id: current.id })
    });

    expect(paired).toHaveLength(2);
    expect(paired[0]?.translationText).toBeUndefined();
  });
});
