import { describe, it, expect, vi } from "vitest";
import {
  backupSwapPartners,
  backupXmlId,
  canAddChildDivision,
  divisionActionEntries,
  findDivisionPlacement,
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

  it("offers an unplaced subtree's head a way back into the document", () => {
    expect(labels("orph")).toEqual(["Place in document", "Delete from project"]);
    expect(labels("orphchild")).toEqual(["Delete from project"]);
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

describe("conversion backups", () => {
  // doc was converted (doc-backup), and so was sec, twice (sec-backup,
  // sec-backup-2). A placed division that merely ends in -backup is not one.
  const withBackups: Division[] = [
    division("doc", "article", '<plus:section ref="sec"/><plus:section ref="notes-backup"/>'),
    division("sec", "section", "<p>converted</p>"),
    division("notes", "section", "<p>notes</p>"),
    division("notes-backup", "section", "<p>placed, so not a backup</p>"),
    division("doc-backup", "article", '<plus:section ref="sec"/>'),
    division("sec-backup", "section", "<p>first</p>"),
    division("sec-backup-2", "section", "<p>second</p>"),
    division("gone-backup", "section", "<p>its original was deleted</p>"),
  ];
  const partners = (xmlId: string) =>
    backupSwapPartners(
      withBackups,
      "doc",
      withBackups.find((d) => d.xmlId === xmlId)!,
    ).map((d) => d.xmlId);

  it("names a backup after its division, numbering past any taken", () => {
    expect(backupXmlId("sec", new Set(["sec"]))).toBe("sec-backup");
    expect(backupXmlId("sec", new Set(["sec-backup", "sec-backup-2"]))).toBe(
      "sec-backup-3",
    );
  });

  it("pairs the root with its backup, both ways", () => {
    expect(partners("doc")).toEqual(["doc-backup"]);
    expect(partners("doc-backup")).toEqual(["doc"]);
  });

  it("offers a division each of its backups", () => {
    expect(partners("sec")).toEqual(["sec-backup", "sec-backup-2"]);
    expect(partners("sec-backup-2")).toEqual(["sec"]);
  });

  it("does not treat a placed division, or one with no original, as a backup", () => {
    expect(partners("notes")).toEqual([]);
    expect(partners("notes-backup")).toEqual([]);
    expect(partners("gone-backup")).toEqual([]);
  });
});
