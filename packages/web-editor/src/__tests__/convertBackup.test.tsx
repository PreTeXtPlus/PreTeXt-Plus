/**
 * Converting a division to PreTeXt keeps its original as an unplaced
 * `<id>-backup` division, and the settings drawer swaps the two versions'
 * content — for the root too, which cannot be replaced by another division.
 *
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import Editors from "../components/Editors";
import type { Division } from "../types/sections";
import type { EditorContentChange } from "../types/editor";
import type { DivisionChanges } from "../store/editorStore";

vi.mock("../components/CodeEditor", () => ({
  __esModule: true,
  default: (props: {
    content: string;
    onChange: (value: string | undefined) => void;
    onConvertToPretext?: () => void;
  }) => (
    <div>
      <textarea
        data-testid="code-editor"
        value={props.content}
        onChange={(e) => props.onChange(e.target.value)}
      />
      {props.onConvertToPretext && (
        <button type="button" onClick={props.onConvertToPretext}>
          Convert to PreTeXt
        </button>
      )}
    </div>
  ),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver =
  globalThis.ResizeObserver ?? (ResizeObserverStub as never);

const latexRootBody = "Hello $x$.\n\n\\plus{section}{s1}\n";

const divisions: Division[] = [
  {
    id: "1",
    xmlId: "doc",
    title: "Main $x$",
    type: "article",
    sourceFormat: "latex",
    source: latexRootBody,
  },
  {
    id: "2",
    xmlId: "s1",
    title: "First",
    type: "section",
    sourceFormat: "latex",
    source: "Some text.\n",
  },
];

function renderEditors() {
  const changes: EditorContentChange[] = [];
  const updates: { xmlId: string; changes: DivisionChanges }[] = [];
  const added: Division[] = [];
  render(
    <Editors
      divisions={divisions}
      rootDivisionId="doc"
      projectType="article"
      title="Doc"
      topBar={{}}
      onContentChange={(c) => changes.push(c)}
      onDivisionUpdate={(xmlId, c) => updates.push({ xmlId, changes: c })}
      onDivisionAdd={(d) => {
        added.push(d);
      }}
    />,
  );
  const lastChange = (xmlId: string) => {
    const forDivision = changes.filter((c) => "xmlId" in c && c.xmlId === xmlId);
    return forDivision[forDivision.length - 1] as
      | { source: string; sourceFormat: string }
      | undefined;
  };
  const fieldsOf = (xmlId: string) =>
    updates
      .filter((u) => u.xmlId === xmlId)
      .reduce<DivisionChanges>((all, u) => ({ ...all, ...u.changes }), {});
  return { added, lastChange, fieldsOf };
}

function openSettingsOf(xmlId: string): HTMLElement {
  const row = screen.getByTestId(`toc-item-${xmlId}`);
  fireEvent.click(within(row).getAllByTestId("toc-title")[0]);
  if (screen.queryByTestId("settings-drawer")) {
    fireEvent.click(screen.getByTestId("settings-drawer-toggle"));
  }
  fireEvent.click(screen.getByTestId("settings-drawer-toggle"));
  return screen.getByTestId("settings-drawer");
}

function convertRoot() {
  fireEvent.click(screen.getByRole("button", { name: "Convert to PreTeXt" }));
  fireEvent.click(
    within(screen.getByRole("dialog")).getByRole("button", { name: "Convert" }),
  );
}

describe("converting a division keeps a backup to swap with", () => {
  it("converts the root in place and keeps the LaTeX as doc-backup", () => {
    const { added, lastChange, fieldsOf } = renderEditors();
    convertRoot();

    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      xmlId: "doc-backup",
      type: "article",
      sourceFormat: "latex",
      title: "Main $x$",
      source: latexRootBody,
    });
    expect(lastChange("doc")?.sourceFormat).toBe("pretext");
    expect(lastChange("doc")?.source).toContain('<plus:section ref="s1"');
    expect(fieldsOf("doc")).toMatchObject({
      sourceFormat: "pretext",
      title: "Main <m>x</m>",
    });
  });

  it("swaps the root and its backup from either drawer, back and forth", () => {
    const { lastChange, fieldsOf } = renderEditors();
    convertRoot();
    const converted = lastChange("doc")!.source;

    // From the root's drawer: the LaTeX comes back, the conversion is kept.
    fireEvent.click(
      within(openSettingsOf("doc")).getByRole("button", {
        name: 'Swap with backup "doc-backup"',
      }),
    );
    expect(lastChange("doc")).toMatchObject({
      source: latexRootBody,
      sourceFormat: "latex",
    });
    expect(fieldsOf("doc")).toMatchObject({ sourceFormat: "latex", title: "Main $x$" });
    expect(lastChange("doc-backup")).toMatchObject({
      source: converted,
      sourceFormat: "pretext",
    });
    expect(fieldsOf("doc-backup")).toMatchObject({
      sourceFormat: "pretext",
      title: "Main <m>x</m>",
    });

    // From the backup's drawer, which says what it is: forward again.
    const drawer = openSettingsOf("doc-backup");
    expect(drawer).toHaveTextContent('A backup of "doc"');
    fireEvent.click(
      within(drawer).getByRole("button", { name: 'Swap with "doc"' }),
    );
    expect(lastChange("doc")).toMatchObject({
      source: converted,
      sourceFormat: "pretext",
    });
    expect(lastChange("doc-backup")).toMatchObject({
      source: latexRootBody,
      sourceFormat: "latex",
    });
  });
});
