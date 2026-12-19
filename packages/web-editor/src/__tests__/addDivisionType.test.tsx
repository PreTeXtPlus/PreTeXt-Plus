/**
 * Adding a division from the TOC: the type offered by default has to be one the
 * parent actually allows — a `<section>` under a `<book>` is not a valid thing
 * to be proposing — and that type has to survive into both the record created
 * on save and the `<plus:* ref/>` placeholder written into the parent.
 *
 * Nothing is created until the draft is saved, so every assertion about the
 * record or the parent's source comes after `saveDraft`.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import Editors from "../components/Editors";
import type { Division } from "../types/sections";
import type { EditorContentChange } from "../types/editor";
import { tocRow } from "./tocTestUtils";
import { legacyDivisions } from "./legacyDivision";
import { wrapDivisionSource } from "../sectionUtils";

// Monaco loads itself from a CDN; the TOC is what's under test here.
vi.mock("@monaco-editor/react", () => ({
  default: () => <div data-testid="monaco-mock" />,
  Editor: () => <div data-testid="monaco-mock" />,
  loader: { config: () => {}, init: () => new Promise(() => {}) },
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

const bookDivisions: Division[] = legacyDivisions([
  {
    id: "1",
    xmlId: "bk",
    title: "Book",
    type: "book",
    sourceFormat: "pretext",
    source:
      '<book xml:id="bk">\n<title>Book</title>\n<plus:chapter ref="ch"/>\n</book>',
  },
  {
    id: "2",
    xmlId: "ch",
    title: "Chapter one",
    type: "chapter",
    sourceFormat: "pretext",
    source: '<chapter xml:id="ch">\n<title>Chapter one</title>\n</chapter>',
  },
]);

function renderEditors(divisions: Division[]) {
  const added: Division[] = [];
  const changes: EditorContentChange[] = [];
  render(
    <Editors
      divisions={divisions}
      rootDivisionId={divisions[0].xmlId}
      projectType={divisions[0].type === "book" ? "book" : "article"}
      title="Doc"
      topBar={{}}
      onContentChange={(c) => changes.push(c)}
      onDivisionAdd={(d) => {
        added.push(d);
      }}
    />,
  );
  return { added, changes };
}

/** Start a new sub-division from the [+] on `label`'s Contents row. */
function addDivisionUnder(label: string) {
  fireEvent.click(within(tocRow(label)).getByTestId("toc-add-child"));
}

/** Save the open draft, creating the division. */
function saveDraft() {
  const form = screen.getByTestId("new-item-pane");
  fireEvent.click(within(form).getByText("Create"));
}

/** The Type dropdown of the open properties form. */
function openTypeSelect() {
  const label = screen.getByText("Type").parentElement!;
  return label.querySelector("select") as HTMLSelectElement;
}

describe("adding a division", () => {
  it("creates a chapter, not a section, under a book", () => {
    const { added, changes } = renderEditors(bookDivisions);
    addDivisionUnder("Book");

    // The form that opens offers only what a book accepts…
    const select = openTypeSelect();
    expect(select.value).toBe("chapter");
    const options = [...select.options].map((o) => o.value);
    expect(options).toContain("part");
    expect(options).not.toContain("section");

    // …and nothing exists yet.
    expect(added).toHaveLength(0);

    saveDraft();
    expect(added).toHaveLength(1);
    expect(added[0].type).toBe("chapter");
    expect(wrapDivisionSource(added[0])).toContain("<chapter ");

    // The placeholder written into the parent names the same type.
    const parentChange = changes.find((c) => "xmlId" in c && c.xmlId === "bk");
    expect(parentChange?.source).toContain(
      `<plus:chapter ref="${added[0].xmlId}"/>`,
    );
  });

  it("creates a section under a chapter", () => {
    const { added } = renderEditors(bookDivisions);
    addDivisionUnder("Chapter one");
    expect(openTypeSelect().value).toBe("section");

    saveDraft();
    expect(added[0].type).toBe("section");
    expect(wrapDivisionSource(added[0])).toContain("<section ");
  });

  it("creates a section under an article root", () => {
    const { added } = renderEditors([
      {
        id: "1",
        xmlId: "doc",
        title: "Document",
        type: "article",
        sourceFormat: "pretext",
        source: "",
      },
    ]);
    addDivisionUnder("Document");

    const options = [...openTypeSelect().options].map((o) => o.value);
    expect(options).toContain("section");
    expect(options).not.toContain("chapter");

    saveDraft();
    expect(added[0].type).toBe("section");
  });
});

// A new division is written in its parent's format, so an author working in
// LaTeX or Markdown stays there without an extra click.
describe("a new division's source format", () => {
  const formatSelect = () => {
    const label = screen.getByText("Source format").parentElement!;
    return label.querySelector("select") as HTMLSelectElement;
  };

  const mixedBook: Division[] = [
    {
      id: "1",
      xmlId: "bk",
      title: "Book",
      type: "book",
      sourceFormat: "markdown",
      source: '::frontmatter{ref="frontmatter"}\n\n::chapter{ref="ch"}',
    },
    { id: "2", xmlId: "frontmatter", title: "", type: "frontmatter", sourceFormat: "pretext", source: "" },
    { id: "3", xmlId: "ch", title: "Chapter one", type: "chapter", sourceFormat: "latex", source: "" },
  ];

  it("defaults to the parent's format", () => {
    const { added } = renderEditors(mixedBook);
    addDivisionUnder("Chapter one");
    expect(formatSelect().value).toBe("latex");
    saveDraft();
    expect(added[0].sourceFormat).toBe("latex");
  });

  it("follows the root, not the always-PreTeXt front matter, under front matter", () => {
    renderEditors(mixedBook);
    addDivisionUnder("Front Matter");
    expect(formatSelect().value).toBe("markdown");
  });

  it("keeps the parent's format through a detour into front matter", () => {
    renderEditors(mixedBook.filter((d) => d.type !== "frontmatter"));
    addDivisionUnder("Book");
    fireEvent.change(openTypeSelect(), { target: { value: "frontmatter" } });
    fireEvent.change(openTypeSelect(), { target: { value: "chapter" } });
    expect(formatSelect().value).toBe("markdown");
  });
});

// Front and back matter are created from the root's [+] like any division,
// but are not like one once chosen: untitled, PreTeXt, one per document, and
// placed by rule rather than at the end.
describe("adding front and back matter", () => {
  /** Pick `type` in the open form's Type dropdown. */
  function chooseType(type: string) {
    fireEvent.change(openTypeSelect(), { target: { value: type } });
  }

  const formFields = () =>
    [...screen.getByTestId("new-item-pane").querySelectorAll("label")].map(
      (l) => l.textContent,
    );

  it("creates a book's frontmatter first, untitled, holding what it must", () => {
    const { added, changes } = renderEditors(bookDivisions);
    addDivisionUnder("Book");

    const options = [...openTypeSelect().options].map((o) => o.value);
    expect(options).toEqual(["chapter", "part", "frontmatter", "backmatter"]);

    chooseType("frontmatter");
    // Nothing to title, and no format to choose: it is PreTeXt.
    expect(formFields()).toEqual(["Type", "ID"]);
    expect(
      (screen.getByTestId("new-item-pane").querySelector("input") as HTMLInputElement).value,
    ).toBe("frontmatter");
    // The draft row moves to where the division will go: straight under the
    // root, ahead of the chapter.
    const rows = [...document.querySelectorAll("[data-testid^='toc-']")]
      .map((el) => el.getAttribute("data-testid"))
      .filter((id) => id === "toc-new-division" || id?.startsWith("toc-item-"));
    expect(rows).toEqual(["toc-item-bk", "toc-new-division", "toc-item-ch"]);

    saveDraft();
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      xmlId: "frontmatter",
      type: "frontmatter",
      title: "",
      sourceFormat: "pretext",
    });
    expect(added[0].source).toContain("<bibinfo>");
    expect(added[0].source).toContain("<titlepage-items/>");
    // An abstract is an article's.
    expect(added[0].source).not.toContain("<abstract>");

    const parentChange = changes.find((c) => "xmlId" in c && c.xmlId === "bk");
    expect(parentChange?.source).toMatch(
      /^\s*<plus:frontmatter ref="frontmatter"\/>\s*<plus:chapter ref="ch"\/>/,
    );
  });

  it("creates a backmatter last, and offers neither a second time", () => {
    const { added, changes } = renderEditors(bookDivisions);
    addDivisionUnder("Book");
    chooseType("backmatter");
    saveDraft();

    expect(added[0]).toMatchObject({ xmlId: "backmatter", type: "backmatter", title: "", source: "" });
    const parentChange = changes.find((c) => "xmlId" in c && c.xmlId === "bk");
    expect(parentChange?.source).toMatch(
      /<plus:chapter ref="ch"\/>\s*<plus:backmatter ref="backmatter"\/>\s*$/,
    );

    // The book now has one: the next new child is offered only the other.
    addDivisionUnder("Book");
    expect([...openTypeSelect().options].map((o) => o.value)).toEqual([
      "chapter",
      "part",
      "frontmatter",
    ]);
  });

  it("restores a title when the author changes their mind", () => {
    renderEditors(bookDivisions);
    addDivisionUnder("Book");
    chooseType("frontmatter");
    chooseType("part");
    expect(formFields()).toEqual(["Title", "Source format", "Type", "ID"]);
    const title = screen.getByTestId("new-item-pane").querySelector("input") as HTMLInputElement;
    expect(title.value).toBe("New Part");
  });

  it("gives an article's frontmatter an abstract", () => {
    const { added } = renderEditors([
      {
        id: "1",
        xmlId: "doc",
        title: "Document",
        type: "article",
        sourceFormat: "pretext",
        source: '<plus:section ref="s"/>',
      },
      { id: "2", xmlId: "s", title: "One", type: "section", sourceFormat: "pretext", source: "" },
    ]);
    addDivisionUnder("Document");
    chooseType("frontmatter");
    saveDraft();
    expect(added[0].source).toContain("<abstract>");
  });
});
