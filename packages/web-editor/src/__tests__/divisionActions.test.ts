import { describe, it, expect, vi } from "vitest";
import {
  backupXmlId,
  canAddChildDivision,
  divisionActionEntries,
  findDivisionPlacement,
  swapPartners,
  type DivisionActionHandlers,
} from "../components/toc/divisionActions";
import type { Division } from "../types/sections";

const division = (
  xmlId: string,
  type: Division["type"],
  source: string,
): Division => ({ id: xmlId, xmlId, title: xmlId, type, sourceFormat: "pretext", source });

// doc → sec → (ex); orph → orphchild, with orph unreachable from doc.
const pool: Division[] = [
  division("doc", "article", '<article xml:id="doc"><plus:section ref="sec"/></article>'),
  division("sec", "section", '<section xml:id="sec"><plus:exercises ref="ex"/></section>'),
  division("ex", "exercises", '<exercises xml:id="ex"/>'),
  division("orph", "section", '<section xml:id="orph"><plus:subsection ref="orphchild"/></section>'),
  division("orphchild", "subsection", '<subsection xml:id="orphchild"/>'),
];

const handlers = (): DivisionActionHandlers => ({
  unplace: vi.fn(),
  remove: vi.fn(),
  placeInDocument: vi.fn(),
});

const labels = (xmlId: string) =>
  divisionActionEntries(
    pool.find((d) => d.xmlId === xmlId)!,
    findDivisionPlacement(pool, "doc", xmlId),
    handlers(),
  ).map((a) => a.label);

describe("findDivisionPlacement", () => {
  it("tells the root, placed divisions and unplaced ones apart", () => {
    expect(findDivisionPlacement(pool, "doc", "doc")).toEqual({ kind: "root" });
    expect(findDivisionPlacement(pool, "doc", "sec")).toEqual({
      kind: "placed",
      parentXmlId: "doc",
    });
    expect(findDivisionPlacement(pool, "doc", "ex")).toEqual({
      kind: "placed",
      parentXmlId: "sec",
    });
    expect(findDivisionPlacement(pool, "doc", "orph")).toEqual({
      kind: "unplaced",
      parentXmlId: null,
    });
    expect(findDivisionPlacement(pool, "doc", "orphchild")).toEqual({
      kind: "unplaced",
      parentXmlId: "orph",
    });
  });

  it("reads a placeholder commented out inside an unused division as unused, not commented", () => {
    const withComment = [
      ...pool,
      division("wrap", "section", '<!-- <plus:subsection ref="inside"/> -->'),
      division("inside", "subsection", "<p/>"),
    ];
    expect(findDivisionPlacement(withComment, "doc", "inside")).toEqual({
      kind: "unplaced",
      parentXmlId: "wrap",
    });
  });
});

describe("canAddChildDivision", () => {
  const canAdd = (xmlId: string) =>
    canAddChildDivision(
      pool.find((d) => d.xmlId === xmlId)!,
      findDivisionPlacement(pool, "doc", xmlId),
    );

  it("lets the root and placed divisions grow, when their type holds divisions", () => {
    expect(canAdd("doc")).toBe(true);
    expect(canAdd("sec")).toBe(true);
    // <exercises> holds no divisions, so there is no child to add.
    expect(canAdd("ex")).toBe(false);
  });

  it("offers an unplaced division no child", () => {
    expect(canAdd("orph")).toBe(false);
    expect(canAdd("orphchild")).toBe(false);
  });
});

describe("divisionActionEntries", () => {
  it("offers the root no drawer actions", () => {
    expect(labels("doc")).toEqual([]);
  });

  it("offers a placed division removal and deletion", () => {
    expect(labels("sec")).toEqual(["Remove from document", "Delete from project"]);
    expect(labels("ex")).toEqual(["Remove from document", "Delete from project"]);
  });

  it("offers an unused division a way into the document, nested or not", () => {
    expect(labels("orph")).toEqual(["Place in document", "Delete from project"]);
    expect(labels("orphchild")).toEqual(["Place in document", "Delete from project"]);
  });

  it("offers a commented-out division no placing: uncommenting is how it goes back", () => {
    const entries = divisionActionEntries(
      pool[3],
      { kind: "unplaced", parentXmlId: "doc", commented: true },
      handlers(),
    );
    expect(entries.map((a) => a.label)).toEqual(["Delete from project"]);
  });

  it("never offers to place a document element inside the document", () => {
    const spare = division("spare", "article", "<p>another article</p>");
    const entries = divisionActionEntries(
      spare,
      { kind: "unplaced", parentXmlId: null },
      handlers(),
    );
    expect(entries.map((a) => a.label)).toEqual(["Delete from project"]);
  });

  it("routes each action to its handler with the division's parent", () => {
    const h = handlers();
    const sec = pool[1];
    const entries = divisionActionEntries(sec, { kind: "placed", parentXmlId: "doc" }, h);
    entries.find((a) => a.label === "Remove from document")!.onClick();
    entries.find((a) => a.label === "Delete from project")!.onClick();
    expect(h.unplace).toHaveBeenCalledWith("sec", "doc");
    expect(h.remove).toHaveBeenCalledWith(sec, "doc");
    expect(entries.find((a) => a.label === "Delete from project")!.danger).toBe(true);
  });
});

describe("swapPartners", () => {
  // doc places sec, other and notes-backup; sec was converted twice
  // (sec-backup, sec-backup-2) and doc once (doc-backup). alt is an
  // alternative version of a section, written unplaced. A placed division that
  // merely ends in -backup is an ordinary placed one.
  const swappable: Division[] = [
    division("doc", "article", '<plus:section ref="sec"/><plus:section ref="other"/><plus:section ref="notes-backup"/><!-- <plus:section ref="hidden"/> -->'),
    division("sec", "section", '<p>converted</p><plus:subsection ref="sub"/>'),
    division("sub", "subsection", "<p>placed subsection</p>"),
    division("other", "section", "<p>other</p>"),
    division("notes-backup", "section", "<p>placed</p>"),
    division("hidden", "section", "<p>commented out</p>"),
    division("doc-backup", "article", '<plus:section ref="sec"/><plus:section ref="inner"/>'),
    division("inner", "section", "<p>inside an unplaced subtree</p>"),
    division("alt", "section", "<p>alternative</p>"),
    division("sec-backup", "section", "<p>first</p>"),
    division("sec-backup-2", "section", "<p>second</p>"),
    division("loose-sub", "subsection", "<p>unplaced subsection</p>"),
  ];
  const partners = (xmlId: string, pool = swappable) =>
    swapPartners(pool, "doc", pool.find((d) => d.xmlId === xmlId)!).map(
      (d) => d.xmlId,
    );

  it("names a backup after its division, numbering past any taken", () => {
    expect(backupXmlId("sec", new Set(["sec"]))).toBe("sec-backup");
    expect(backupXmlId("sec", new Set(["sec-backup", "sec-backup-2"]))).toBe(
      "sec-backup-3",
    );
  });

  it("pairs the root with unplaced divisions of its type, both ways", () => {
    expect(partners("doc")).toEqual(["doc-backup"]);
    expect(partners("doc-backup")).toEqual(["doc"]);
  });

  it("offers a placed division every unused one of its type, its own backups first", () => {
    expect(partners("sec")).toEqual(["sec-backup", "sec-backup-2", "inner", "alt"]);
    expect(partners("other")).toEqual(["inner", "alt", "sec-backup", "sec-backup-2"]);
    expect(partners("sub")).toEqual(["loose-sub"]);
  });

  it("offers an unused division every placed one of its type, in document order", () => {
    expect(partners("alt")).toEqual(["sec", "other", "notes-backup"]);
    expect(partners("sec-backup-2")).toEqual(["sec", "other", "notes-backup"]);
    expect(partners("loose-sub")).toEqual(["sub"]);
  });

  it("offers one held by an unused division the same as any other", () => {
    expect(partners("inner")).toEqual(["sec", "other", "notes-backup"]);
  });

  it("leaves out commented-out divisions", () => {
    expect(partners("hidden")).toEqual([]);
    expect(partners("sec")).not.toContain("hidden");
    expect(partners("alt")).not.toContain("hidden");
  });

  it("leaves out a pair the swap would make a cycle of", () => {
    // wrap places sec; swapped into sec, sec would place itself, and swapped
    // into other it would be fine.
    const pool = [
      ...swappable,
      division("wrap", "section", '<plus:subsection ref="sub"/><plus:section ref="sec"/>'),
    ];
    expect(partners("wrap", pool)).not.toContain("sec");
    expect(partners("wrap", pool)).toContain("other");
    expect(partners("sec", pool)).not.toContain("wrap");
    // An unplaced article that places a section is no cycle for the root.
    expect(partners("doc", pool)).toEqual(["doc-backup"]);
  });
});
