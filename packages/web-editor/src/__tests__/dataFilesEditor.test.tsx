/**
 * Data files in the editor: listed with the snippets, added from a form in the
 * editor pane, and renamed or removed along with the links to them.
 *
 * @vitest-environment jsdom
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { forwardRef, useImperativeHandle } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import Editors from "../components/Editors";
import type { Division } from "../types/sections";
import type { Asset, EditorContentChange, Exercise, ProjectFile, Snippet } from "../types/editor";

vi.mock("../components/CodeEditor", () => {
  const Mock = forwardRef(
    (props: { content: string; onChange: (value: string | undefined) => void }, ref) => {
      useImperativeHandle(ref, () => ({ focus: () => {}, flushPendingChange: () => {} }));
      return (
        <textarea data-testid="code-editor" value={props.content} onChange={(e) => props.onChange(e.target.value)} />
      );
    },
  );
  return { __esModule: true, default: Mock };
});
vi.mock("../components/LivePreview", () => ({
  __esModule: true,
  default: (props: { content: string }) => <pre data-testid="live-preview">{props.content}</pre>,
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

const divisions: Division[] = [
  {
    id: "1", xmlId: "doc", title: "Main", type: "article", sourceFormat: "pretext",
    source: '<p>Get <plus:dataurl ref="iris"/> or <plus:dataurl ref="gone"/>.</p>\n<plus:snippet ref="sn"/>',
  },
];
const snippet: Snippet = { id: "s1", ref: "sn", source: 'See :dataurl{ref="iris"} here.', sourceFormat: "markdown" };
const exercise: Exercise = {
  id: "e1", ref: "ex", title: "Q", source: '<statement><p><plus:dataurl ref="iris"/></p></statement>', attrs: {},
};
const iris: ProjectFile = { id: "f1", ref: "iris", title: "Iris", path: "data/iris.csv", source: "a,b\n" };
const budget: ProjectFile = {
  id: "f2", ref: "budget", path: "data/budget.xlsx", source: "", binary: true, url: "/external/data/budget.xlsx",
};
const script: ProjectFile = { id: "f3", ref: "file_x", path: "dots/main.js", source: "draw();" };

function renderEditors(overrides: Partial<Parameters<typeof Editors>[0]> = {}) {
  const changes: EditorContentChange[] = [];
  const onCreateFile = vi.fn(async (file: ProjectFile) => file);
  const onFileUpload = vi.fn(
    async (_file: File, path: string, ref: string, title?: string): Promise<ProjectFile> => ({
      id: `u-${ref}`, ref, title, path, source: "", binary: true, url: `/external/${path}`,
    }),
  );
  const onFileUpdate = vi.fn(async () => {});
  const onFileRemove = vi.fn();
  render(
    <Editors
      divisions={structuredClone(divisions)}
      rootDivisionId="doc"
      projectType="article"
      title="Doc"
      topBar={{}}
      projectSnippets={[snippet]}
      projectExercises={[exercise]}
      projectFiles={[iris, budget, script]}
      onContentChange={(c) => changes.push(c)}
      onCreateFile={onCreateFile}
      onFileUpload={onFileUpload}
      onFileUpdate={onFileUpdate}
      onFileRemove={onFileRemove}
      {...overrides}
    />,
  );
  /** The last source reported for each record, by ref. */
  const sources = () =>
    Object.fromEntries(changes.map((c) => ["xmlId" in c ? c.xmlId : c.ref, c.source]));
  return { onCreateFile, onFileUpload, onFileUpdate, onFileRemove, sources };
}

const list = () => within(screen.getByTestId("data-file-list"));
const showSnippets = () => fireEvent.click(screen.getByTestId("explorer-tab-snippets"));
const open = (ref: string) => fireEvent.click(within(screen.getByTestId(`data-file-row-${ref}`)).getByRole("button"));
const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });
const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const choose = (name: string, content: BlobPart) =>
  fireEvent.change(screen.getByTestId("new-data-file-input"), { target: { files: [new File([content], name)] } });
const commit = async (label: string, value: string) => {
  type(label, value);
  await act(async () => {
    fireEvent.keyDown(field(label), { key: "Enter" });
    fireEvent.blur(field(label));
  });
};

afterEach(() => vi.restoreAllMocks());

describe("the Data files group", () => {
  it("lists the data files under the snippets, with the missing and the unused marked", () => {
    renderEditors();
    showSnippets();

    expect(list().getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Irisiris.csv",
      "⚠gone — missing data file",
      "budget.xlsxbudget.xlsx — not used yet",
    ]);
    expect(screen.getByTestId("snippet-row-sn")).toBeInTheDocument();
  });

  it("is absent from a host that keeps no files", () => {
    renderEditors({ projectFiles: undefined, onCreateFile: undefined });
    showSnippets();
    expect(screen.queryByTestId("data-file-list")).toBeNull();
  });

  it("offers a reader nothing to add", () => {
    renderEditors({ readOnly: true });
    showSnippets();
    expect(screen.queryByTestId("toc-new-data-file-btn")).toBeNull();
    open("gone");
    expect(screen.queryByTestId("new-item-pane")).toBeNull();
  });
});

describe("opening a data file", () => {
  it("edits a text file, with its settings and embed code showing", () => {
    const { sources } = renderEditors();
    showSnippets();
    open("iris");

    expect(screen.getByTestId("editor-target-title")).toHaveTextContent("Iris");
    expect(within(screen.getByRole("tab", { name: /Iris/ })).getByTitle("Data file")).toBeInTheDocument();
    expect(within(screen.getByTestId("data-file-settings")).getByText('<plus:dataurl ref="iris"/>')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("code-editor"), { target: { value: "a,b\n1,2\n" } });
    expect(sources()).toEqual({ iris: "a,b\n1,2\n" });
  });

  it("shows a note in place of the editor for an upload", () => {
    renderEditors();
    showSnippets();
    open("budget");

    expect(screen.getByTestId("uploaded-data-file")).toHaveTextContent("budget.xlsx is kept as it was uploaded");
    expect(screen.getByTestId("code-editor").parentElement).toHaveClass("hidden");
    expect(screen.getByTestId("data-file-settings")).toHaveTextContent("isn't used in the document yet");
  });
});

describe("adding a data file", () => {
  it("uploads a spreadsheet under what its name suggests, and opens it", async () => {
    const { onFileUpload } = renderEditors();
    showSnippets();
    fireEvent.click(screen.getByTestId("toc-new-data-file-btn"));
    choose("Sales figures.xlsx", "PK");

    expect([field("Title").value, field("ID").value, field("File name").value]).toEqual([
      "Sales figures", "sales-figures", "Sales-figures.xlsx",
    ]);
    await click("Create");
    expect(onFileUpload).toHaveBeenCalledWith(expect.any(File), "data/Sales-figures.xlsx", "sales-figures", "Sales figures");
    expect(screen.queryByTestId("new-item-pane")).toBeNull();
    expect(screen.getByTestId("editor-target-title")).toHaveTextContent("Sales figures");
  });

  it("keeps a csv as text to edit", async () => {
    const { onCreateFile, onFileUpload } = renderEditors();
    showSnippets();
    fireEvent.click(screen.getByTestId("toc-new-data-file-btn"));
    choose("heights.csv", "h\r\n1\r\n");
    await click("Create");

    expect(onFileUpload).not.toHaveBeenCalled();
    expect(onCreateFile).toHaveBeenCalledWith(
      expect.objectContaining({ ref: "heights", title: "Heights", path: "data/heights.csv", source: "h\n1\n" }),
    );
    expect(screen.getByTestId("code-editor")).toHaveValue("h\n1\n");
  });

  it("starts an empty text file from a title alone, and refuses any other kind", async () => {
    const { onCreateFile } = renderEditors();
    showSnippets();
    fireEvent.click(screen.getByTestId("toc-new-data-file-btn"));
    type("Title", "Rainfall");
    expect(field("File name").value).toBe("rainfall.csv");

    type("File name", "rainfall.xlsx");
    await click("Create");
    expect(screen.getByRole("alert")).toHaveTextContent("ending for a text file");

    type("File name", "rainfall.tsv");
    await click("Create");
    expect(onCreateFile).toHaveBeenCalledWith(expect.objectContaining({ ref: "rainfall", path: "data/rainfall.tsv", source: "" }));
  });

  it("refuses a taken name or ID, and shows what the host says", async () => {
    renderEditors({
      onCreateFile: async () => {
        throw new Error("Asset limit (100) reached for this account.");
      },
    });
    showSnippets();
    fireEvent.click(screen.getByTestId("toc-new-data-file-btn"));
    type("Title", "Iris two");
    type("File name", "iris.csv");
    await click("Create");
    expect(screen.getByRole("alert")).toHaveTextContent("already a data file named iris.csv");

    type("File name", "iris-two.csv");
    type("ID", "sn");
    await click("Create");
    expect(screen.getByRole("alert")).toHaveTextContent('"sn" is already used');

    type("ID", "iris-two");
    await click("Create");
    expect(screen.getByRole("alert")).toHaveTextContent("Asset limit (100) reached");
    expect(screen.getByTestId("new-item-pane")).toBeInTheDocument();
  });

  it("fills in for a missing one, whose links follow the ID it is given", async () => {
    const { sources } = renderEditors();
    showSnippets();
    open("gone");
    expect(screen.getByTestId("new-item-heading")).toHaveTextContent("Add missing data file");
    expect(field("ID").value).toBe("gone");

    choose("found.csv", "x\n");
    type("ID", "found");
    await click("Create");
    expect(sources().doc).toContain('<plus:dataurl ref="found"/>');
    expect(list().queryByText(/missing data file/)).toBeNull();
  });

  it("drops a missing one's links instead, when that is what the author wants", async () => {
    const { sources } = renderEditors();
    showSnippets();
    open("gone");
    await click("Remove from document");
    expect(sources().doc).not.toContain('ref="gone"');
    expect(sources().doc).toContain('ref="iris"');
  });
});

describe("changing a data file", () => {
  it("renames its ID in divisions, snippets and exercises", async () => {
    const { onFileUpdate, sources } = renderEditors();
    showSnippets();
    open("iris");
    await commit("ID", "flowers");

    expect(onFileUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: "f1", ref: "flowers", path: "data/iris.csv" }));
    expect(sources()).toMatchObject({
      doc: expect.stringContaining('<plus:dataurl ref="flowers"/>'),
      sn: 'See :dataurl{ref="flowers"} here.',
      ex: '<statement><p><plus:dataurl ref="flowers"/></p></statement>',
    });
    expect(screen.getByTestId("editor-target-title")).toHaveTextContent("Iris");
  });

  it("renames the file, but not to a taken name or one that would stop it being text", async () => {
    const { onFileUpdate } = renderEditors({
      projectFiles: [iris, { ...iris, id: "f9", ref: "other", path: "data/other.csv" }],
    });
    showSnippets();
    open("iris");
    await commit("File name", "other.csv");
    expect(screen.getByTestId("data-file-settings")).toHaveTextContent("already a data file named other.csv");
    await commit("File name", "iris.xlsx");
    expect(screen.getByTestId("data-file-settings")).toHaveTextContent("ending for a text file");
    expect(onFileUpdate).not.toHaveBeenCalled();

    await commit("File name", "flowers.csv");
    expect(onFileUpdate).toHaveBeenCalledWith(expect.objectContaining({ ref: "iris", path: "data/flowers.csv", source: "a,b\n" }));
  });

  it("changes a link's text with its title, in the assembled document", async () => {
    renderEditors({ onPreviewRebuild: async () => {} });
    showSnippets();
    open("iris");
    await commit("Title", "Iris data");
    fireEvent.click(screen.getByTestId("explorer-tab-toc"));
    fireEvent.click(screen.getAllByText("Main")[0]);
    expect(screen.getByTestId("live-preview")).toHaveTextContent('<dataurl source="data/iris.csv">Iris data</dataurl>');
  });

  it("removes it with every link to it, once confirmed", async () => {
    const { onFileRemove, sources } = renderEditors();
    showSnippets();
    open("iris");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await click("Delete file");
    expect(onFileRemove).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await click("Delete file");
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("taken out everywhere the document uses it"));
    expect(onFileRemove).toHaveBeenCalledWith(expect.objectContaining({ id: "f1" }));
    for (const source of [sources().doc, sources().sn, sources().ex]) expect(source).not.toContain("iris");
    expect(screen.queryByTestId("data-file-row-iris")).toBeNull();
  });
});

describe("a data file a program reads", () => {
  const PROGRAM = '<program interactive="activecode" language="python" add-files="iris, iris-b"><code>open("iris.csv")</code></program>';
  const reading: Division[] = [
    { ...divisions[0], source: `<plus:datafile ref="iris" hide="yes"/>\n${PROGRAM}\n<plus:snippet ref="sn"/>` },
  ];
  const second: Snippet = { ...snippet, source: '::datafile{ref="iris" instance="b"}' };
  const renderReading = () =>
    renderEditors({ divisions: reading, projectSnippets: [second], projectExercises: [], onPreviewRebuild: async () => {} });

  it("opens on the embed code for a program, which can hide the data", () => {
    renderReading();
    showSnippets();
    open("iris");
    const settings = within(screen.getByTestId("data-file-settings"));
    expect(field("Use as").value).toBe("datafile");
    expect(settings.getByTestId("settings-embed-code")).toHaveTextContent('<plus:datafile ref="iris"/>');
    expect(settings.getByText('add-files="iris"')).toBeInTheDocument();
    expect(settings.getByText('open("iris.csv")')).toBeInTheDocument();

    fireEvent.click(settings.getByLabelText("Hide the data on web pages"));
    expect(settings.getByTestId("settings-embed-code")).toHaveTextContent('<plus:datafile ref="iris" hide="yes"/>');
    type("Use as", "dataurl");
    expect(settings.getByTestId("settings-embed-code")).toHaveTextContent('<plus:dataurl ref="iris"/>');
  });

  it("tells a LaTeX author where the program itself can go", () => {
    const latex: Division[] = [{ ...divisions[0], sourceFormat: "latex", source: "\\plus{datafile}{iris}" }];
    renderEditors({ divisions: latex, projectSnippets: [], projectExercises: [] });
    showSnippets();
    open("iris");
    expect(screen.getByTestId("settings-embed-code")).toHaveTextContent("\\plus{datafile}{iris}");
    expect(screen.getByTestId("data-file-settings")).toHaveTextContent("The program itself has to be written in PreTeXt");
  });

  it("offers no embed code for an upload, and says why", () => {
    renderReading();
    showSnippets();
    open("budget");
    type("Use as", "datafile");
    expect(screen.queryByTestId("settings-embed-code")).toBeNull();
    expect(screen.getByTestId("data-file-settings")).toHaveTextContent("a program can only read a data file kept as text");
  });

  it("puts its text in the previewed document, as it is typed", () => {
    renderReading();
    expect(screen.getByTestId("live-preview")).toHaveTextContent('filename="iris.csv" hide="yes"><pre>a,b </pre></datafile>');
    showSnippets();
    open("iris");
    fireEvent.change(screen.getByTestId("code-editor"), { target: { value: "c,d\n" } });
    fireEvent.click(screen.getByTestId("explorer-tab-toc"));
    fireEvent.click(screen.getAllByText("Main")[0]);
    expect(screen.getByTestId("live-preview")).toHaveTextContent("<pre>c,d </pre></datafile>");
  });

  it("takes its new ID to the programs that name it, under every instance", async () => {
    const { sources } = renderReading();
    showSnippets();
    open("iris");
    await commit("ID", "flowers");
    expect(sources().doc).toContain('<plus:datafile ref="flowers" hide="yes"/>');
    expect(sources().doc).toContain('add-files="flowers, flowers-b"');
    expect(sources().sn).toBe('::datafile{ref="flowers" instance="b"}');
  });

  it("leaves no program naming it once it is deleted", async () => {
    const { sources } = renderReading();
    showSnippets();
    open("iris");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await click("Delete file");
    expect(sources().doc).not.toContain("add-files");
    expect(sources().doc).not.toContain("plus:datafile");
    expect(sources().doc).toContain('<program interactive="activecode" language="python"><code>');
    expect(sources().sn).toBe("");
  });
});

describe("an interactive", () => {
  it("cannot be given the ID data, whose folder holds the data files", async () => {
    const onCreateExercise = vi.fn();
    renderEditors({ onCreateExercise });
    fireEvent.click(screen.getByTestId("explorer-tab-interactives"));
    fireEvent.click(screen.getByRole("button", { name: "New interactive" }));
    type("Title", "Data");
    expect(field("ID").value).toBe("data-2");
    type("ID", "data");
    await click("Create");
    expect(screen.getByText(/An interactive can't have the ID "data"/)).toBeInTheDocument();
    expect(onCreateExercise).not.toHaveBeenCalled();
  });
});

describe("a data file a diagram reads", () => {
  const plot: Asset = {
    id: "a1", ref: "plot", title: "Petals", sourceFormat: "prefigure", shortDescription: "Petals",
    source: '<diagram>\n  <read filename="iris.csv" name="iris"/>\n</diagram>',
  };
  const blank: Asset = { ...plot, id: "a2", ref: "blank", title: "Blank", source: "<diagram>\n</diagram>" };
  const renderPlots = (overrides: Partial<Parameters<typeof Editors>[0]> = {}) =>
    renderEditors({
      divisions: [{ ...divisions[0], source: '<plus:image ref="plot"/>' }],
      projectSnippets: [],
      projectExercises: [],
      projectAssets: [plot, blank],
      onPreviewRebuild: async () => {},
      ...overrides,
    });
  const openImage = async (ref: string) => {
    // The tab of the view that is showing would hide it.
    if (!screen.queryByTestId(`asset-row-${ref}`)) fireEvent.click(screen.getByTestId("explorer-tab-assets"));
    fireEvent.click(within(screen.getByTestId(`asset-row-${ref}`)).getAllByRole("button")[0]);
    if (!screen.queryByTestId("image-data-files")) fireEvent.click(screen.getByTestId("settings-drawer-toggle"));
  };
  const data = () => within(screen.getByTestId("image-data-files"));

  it("counts as used, and shows what to write in one", () => {
    renderPlots();
    showSnippets();
    expect(list().getAllByRole("listitem")[0].textContent).toBe("Irisiris.csv");
    open("iris");
    const settings = within(screen.getByTestId("data-file-settings"));
    expect(field("Use as").value).toBe("diagram");
    expect(settings.getByTestId("settings-embed-code")).toHaveTextContent('<read filename="iris.csv" name="iris"/>');
    expect(screen.getByTestId("data-file-settings")).toHaveTextContent("Read by “Petals”");
  });

  it("has a diagram that reads it for its preview, and the author's choice of several", () => {
    renderPlots({ projectAssets: [plot, blank, { ...plot, id: "a3", ref: "plot2", title: "Sepals" }] });
    showSnippets();
    open("iris");
    const preview = within(screen.getByTestId("data-file-preview"));
    expect(preview.getAllByRole("option").map((o) => o.textContent)).toEqual(["Petals", "Sepals"]);
    expect(preview.getByTestId("asset-preview")).toBeInTheDocument();
    open("budget");
    expect(screen.getByTestId("data-file-preview")).toHaveTextContent("has no preview of its own");
  });

  it("takes its new file name to the diagram", async () => {
    const { sources } = renderPlots();
    showSnippets();
    open("iris");
    await commit("File name", "flowers.csv");
    expect(sources()).toEqual({ plot: plot.source!.replace("iris.csv", "flowers.csv") });
  });

  it("is deleted only after saying which images need it", async () => {
    const { sources } = renderPlots();
    showSnippets();
    open("iris");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await click("Delete file");
    expect(confirm).toHaveBeenCalledWith("Delete iris.csv from the project? These images read it and can't be drawn without it: “Petals”.");
    // What reads it stays, so that the image can say what it is missing.
    expect(sources()).toEqual({});
    await openImage("plot");
    expect(data().getByTestId("image-data-file-iris.csv")).toHaveTextContent("not in the project");
  });

  it("is listed with the image, which opens it, and can be read by another", async () => {
    const { sources } = renderPlots();
    await openImage("plot");
    expect(data().getAllByRole("listitem").map((row) => row.textContent)).toEqual(["iris.csv"]);
    // An upload is not offered, nor what it reads already.
    expect(within(field("Add data")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Add data…", "New data file…"]);

    await openImage("blank");
    expect(data().queryAllByRole("listitem")).toEqual([]);
    type("Add data", "iris");
    expect(sources()).toEqual({ blank: '<diagram>\n  <read filename="iris.csv" name="iris"/>\n</diagram>' });
    expect(screen.getByTestId("code-editor")).toHaveValue(sources().blank);

    fireEvent.click(data().getByRole("button", { name: "iris.csv" }));
    expect(screen.getByTestId("editor-target-title")).toHaveTextContent("Iris");
  });

  it("can be made for an image, which then reads it and is open again", async () => {
    const { onCreateFile, sources } = renderPlots();
    await openImage("blank");
    type("Add data", "\u0000new");
    expect(screen.getByTestId("new-item-pane")).toHaveTextContent("The image blank will read this file");
    choose("Heights in cm.csv", "h;w\n1;2\n");
    await click("Create");
    expect(onCreateFile).toHaveBeenCalledWith(expect.objectContaining({ path: "data/Heights-in-cm.csv" }));
    expect(sources()).toEqual({
      blank: '<diagram>\n  <read filename="Heights-in-cm.csv" name="Heights_in_cm" delimiter=";"/>\n</diagram>',
    });
    expect(screen.getByTestId("editor-target-title")).toHaveTextContent("Blank");
  });

  it("can be filled in where an image reads one that is missing", async () => {
    const { onCreateFile, sources } = renderPlots({ projectFiles: [] });
    await openImage("plot");
    await click("Add it…");
    expect(screen.getByTestId("new-item-heading")).toHaveTextContent("Add missing data file");
    // The image's own settings are still there, behind the form.
    const form = within(screen.getByTestId("new-item-pane"));
    expect(["Title", "ID", "File name"].map((label) => (form.getByLabelText(label) as HTMLInputElement).value)).toEqual([
      "Iris", "iris", "iris.csv",
    ]);
    // A chosen csv is stored under the name the diagram reads it by.
    choose("download (3).csv", "a\n1\n");
    expect(field("File name").value).toBe("iris.csv");
    await click("Create");
    expect(onCreateFile).toHaveBeenCalledWith(expect.objectContaining({ path: "data/iris.csv", source: "a\n1\n" }));
    expect(sources()).toEqual({});
    expect(screen.getByTestId("editor-target-title")).toHaveTextContent("Petals");
  });

  it("is followed by the diagram when it is given another name instead, and opens if it is empty", async () => {
    const { sources } = renderPlots({ projectFiles: [] });
    await openImage("plot");
    await click("Add it…");
    type("File name", "irises.tsv");
    await click("Create");
    expect(sources()).toEqual({ plot: plot.source!.replace("iris.csv", "irises.tsv") });
    expect(screen.getByTestId("editor-target-title")).toHaveTextContent("Iris");
    expect(screen.getByTestId("data-file-settings")).toBeInTheDocument();
  });

  it("offers a reader the list and nothing to change", async () => {
    renderPlots({ readOnly: true });
    await openImage("plot");
    expect(data().getByRole("button", { name: "iris.csv" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Add data")).toBeNull();
  });
});
