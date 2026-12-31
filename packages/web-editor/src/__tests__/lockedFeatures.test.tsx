/**
 * What a host without an account behind it can't offer (`lockedFeatures`, and
 * the `lockedReason` of the things a host supplies itself): it stays where an
 * author would look for it, grayed out, saying why, and does nothing.
 *
 * @vitest-environment jsdom
 */
import { afterEach, describe, it, expect, vi } from "vitest";
import { forwardRef, useImperativeHandle, useState } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Editors from "../components/Editors";
import { DialogTabs } from "../components/DialogTabs";
import LockedButton from "../components/LockedButton";
import MenuDropdown, { type MenuEntry } from "../components/MenuDropdown";
import type { LockedFeatures } from "../components/lockedFeatures";
import type { Division } from "../types/sections";
import type { Asset, ProjectFile } from "../types/editor";

vi.mock("../components/CodeEditor", () => {
  const Mock = forwardRef((props: { content: string }, ref) => {
    useImperativeHandle(ref, () => ({ focus: () => {}, flushPendingChange: () => {} }));
    return <textarea data-testid="code-editor" value={props.content} readOnly />;
  });
  return { __esModule: true, default: Mock };
});

vi.mock("../components/LivePreview", () => ({
  __esModule: true,
  default: () => <div data-testid="live-preview" />,
}));

vi.mock("@monaco-editor/react", () => ({
  Editor: ({ value, onChange }: { value?: string; onChange?: (value: string | undefined) => void }) => (
    <textarea value={value ?? ""} onChange={(e) => onChange?.(e.target.value)} />
  ),
}));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

const LOCKED: Required<LockedFeatures> = {
  save: "Saving needs an account.",
  imageUpload: "Uploading images needs an account.",
  fileUpload: "Uploading files needs an account.",
  sharedDocinfo: "Sharing macros needs an account.",
  feedback: "Feedback needs an account.",
};

const divisions: Division[] = [
  { id: "1", xmlId: "doc", title: "Main", type: "article", sourceFormat: "pretext", source: "<p>Hi</p>" },
];
const plot: Asset = { id: "a1", ref: "plot", title: "Plot", sourceFormat: "asymptote", source: "draw();" };

// One array each: a new identity in a pool prop resets the pool.
const NONE: never[] = [];
const PLOTS = [plot];

function renderEditors(overrides: Partial<Parameters<typeof Editors>[0]> = {}) {
  const onAssetUpload = vi.fn(async (_file: File, title = "") => ({ id: "up", ref: "up", title }));
  const onCreateGenerated = vi.fn(async (format: Asset["sourceFormat"], title: string, ref?: string) => ({
    id: "g1", ref: ref ?? "g1", title, sourceFormat: format, source: "",
  }));
  const onCreateFile = vi.fn(async (file: ProjectFile) => ({ ...file, id: "f1" }));
  render(
    <Editors
      divisions={structuredClone(divisions)}
      rootDivisionId="doc"
      projectType="article"
      title="Doc"
      projectAssets={NONE}
      projectSnippets={NONE}
      projectExercises={NONE}
      projectFiles={NONE}
      onContentChange={() => {}}
      onAssetUpload={onAssetUpload}
      onCreateGenerated={onCreateGenerated}
      onCreateFile={onCreateFile}
      lockedFeatures={LOCKED}
      saveAndCloseLabel="Manage Project"
      topBar={{}}
      {...overrides}
    />,
  );
  return { onAssetUpload, onCreateGenerated, onCreateFile };
}

const openMenu = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const chooseFromFile = (name: string) => {
  openMenu("File");
  fireEvent.click(screen.getByRole("menuitem", { name }));
};
const openNewImage = () => chooseFromFile("New Image…");

afterEach(() => vi.restoreAllMocks());

describe("a locked menu item", () => {
  const Harness = ({ entries }: { entries: MenuEntry[] }) => {
    const [open, setOpen] = useState(true);
    return <MenuDropdown label="File" entries={entries} isOpen={open} onOpenChange={setOpen} />;
  };

  it("says why, and does nothing by mouse or keyboard", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <Harness entries={[{ kind: "item", key: "x", label: "Publish", onSelect, lockedReason: "Needs an account." }]} />,
    );
    const item = screen.getByRole("menuitem", { name: /Publish/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).toHaveTextContent("Needs an account.");

    await user.click(item);
    item.focus();
    expect(item).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("a locked button", () => {
  const boxAt = (left: number) =>
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left, right: left + 20 } as DOMRect);

  it("takes focus and is described by its reason", () => {
    render(<LockedButton reason="Needs an account.">Go</LockedButton>);
    const button = screen.getByRole("button", { name: "Go" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toBeEnabled();
    expect(button).toHaveAccessibleDescription("Needs an account.");
  });

  it("keeps the reason inside the window", () => {
    boxAt(window.innerWidth - 100);
    render(<LockedButton reason="Needs an account.">Go</LockedButton>);
    fireEvent.focus(screen.getByRole("button"));
    // 100px of room for a 240px bubble and its 8px margin.
    expect(screen.getByRole("tooltip")).toHaveStyle({ transform: "translateX(-148px)" });
  });

  it("leaves it lined up with the button where there is room", () => {
    boxAt(50);
    render(<LockedButton reason="Needs an account.">Go</LockedButton>);
    fireEvent.focus(screen.getByRole("button"));
    expect(screen.getByRole("tooltip").style.transform).toBe("");
  });
});

describe("a locked tab", () => {
  it("can't be selected", () => {
    const onSelect = vi.fn();
    render(
      <DialogTabs
        tabs={[{ id: "a", label: "A" }, { id: "b", label: "B", lockedReason: "Needs an account." }]}
        active="a"
        onSelect={onSelect}
      />,
    );
    const tab = screen.getByRole("button", { name: "B" });
    expect(tab).toHaveAttribute("aria-disabled", "true");
    expect(tab).toHaveAttribute("title", "Needs an account.");
    fireEvent.click(tab);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "A" }));
    expect(onSelect).toHaveBeenCalledWith("a");
  });
});

describe("saving, locked", () => {
  it("shows the project as not saved, with the reason, in place of a save state", () => {
    renderEditors({ topBar: { saveStatus: "saved" } });
    const status = screen.getByTestId("save-status");
    expect(status).toHaveAccessibleName("Not saved");
    expect(status).toHaveAccessibleDescription(LOCKED.save);
    expect(status).not.toHaveAttribute("data-status");
  });

  it("grays out File → Save & Close, under the host's name for it, with no handler to call", () => {
    renderEditors();
    openMenu("File");
    const item = screen.getByRole("menuitem", { name: /Manage Project/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).toHaveTextContent(LOCKED.save);
  });

  it("leaves both out for a host that neither saves nor locks saving", () => {
    renderEditors({ lockedFeatures: undefined });
    expect(screen.queryByTestId("save-status")).not.toBeInTheDocument();
    openMenu("File");
    expect(screen.queryByRole("menuitem", { name: /Manage Project/ })).not.toBeInTheDocument();
  });
});

describe("the primary action", () => {
  it("is grayed out with its reason", () => {
    renderEditors({ topBar: { primaryAction: { label: "Build", icon: <svg />, lockedReason: "No account." } } });
    const button = screen.getByRole("button", { name: "Build" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("No account.");
  });

  it("runs when it is not locked", () => {
    const onSelect = vi.fn();
    renderEditors({ topBar: { primaryAction: { label: "Build", icon: <svg />, onSelect } } });
    fireEvent.click(screen.getByRole("button", { name: "Build" }));
    expect(onSelect).toHaveBeenCalled();
  });
});

describe("uploading images, locked", () => {
  it("opens the form on the first image that can be made, with Upload and URL grayed out", () => {
    renderEditors();
    openNewImage();
    const form = within(screen.getByTestId("new-item-pane"));
    for (const name of ["Upload", "URL"])
      expect(form.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
    expect(form.getByTestId("new-asset-locked")).toHaveTextContent(LOCKED.imageUpload);

    fireEvent.click(form.getByRole("button", { name: "Upload" }));
    expect(screen.queryByText(/drag & drop/)).not.toBeInTheDocument();
  });

  it("still makes one from source, and uploads nothing", async () => {
    const { onAssetUpload, onCreateGenerated } = renderEditors();
    openNewImage();
    const form = within(screen.getByTestId("new-item-pane"));
    fireEvent.change(form.getByPlaceholderText("My image"), { target: { value: "My graph" } });
    await act(async () => fireEvent.click(form.getByRole("button", { name: "Create" })));
    expect(onCreateGenerated).toHaveBeenCalledWith("prefigure", "My graph", "my-graph");
    expect(onAssetUpload).not.toHaveBeenCalled();
  });

  it("shows the tabs to a host that has no upload to offer", () => {
    renderEditors({ onAssetUpload: undefined });
    openNewImage();
    expect(screen.getByRole("button", { name: "Upload" })).toHaveAttribute("aria-disabled", "true");
  });
});

describe("uploading files, locked", () => {
  const choose = (file: File) => {
    const input = screen.getByTestId("new-item-pane").querySelector('input[type="file"]')!;
    fireEvent.change(input, { target: { files: [file] } });
  };

  it("says so in the data file form, and refuses a file that is not text with the reason", async () => {
    const { onCreateFile } = renderEditors();
    chooseFromFile("New Data File…");
    const pane = screen.getByTestId("new-item-pane");
    expect(pane).toHaveTextContent(LOCKED.fileUpload);

    choose(new File([new Uint8Array([0, 1, 2, 255])], "sheet.xlsx"));
    fireEvent.click(await within(pane).findByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(pane).toHaveTextContent(`sheet.xlsx is not a text file. ${LOCKED.fileUpload}`),
    );
    expect(onCreateFile).not.toHaveBeenCalled();
  });
});

describe("shared macros, locked", () => {
  it("shows the checkbox disabled, with the reason", async () => {
    renderEditors();
    openMenu("File");
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: /^Edit (Macros|Preamble)/ })));
    expect(screen.getByRole("checkbox", { name: /shared macros/ })).toBeDisabled();
    expect(screen.getByTestId("shared-docinfo-locked")).toHaveTextContent(LOCKED.sharedDocinfo);
  });
});

describe("feedback, locked", () => {
  it("grays out a dialog's feedback link, so nobody writes to a form that goes nowhere", async () => {
    renderEditors();
    openMenu("File");
    await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Import…" })));
    const link = screen.getByRole("button", { name: "Give feedback on conversion" });
    expect(link).toHaveAttribute("aria-disabled", "true");
    expect(link).toHaveAccessibleDescription(LOCKED.feedback);
    fireEvent.click(link);
    expect(screen.queryByRole("textbox", { name: /feedback/i })).not.toBeInTheDocument();
  });
});

describe("a locked generator", () => {
  it("can be edited, with Preview grayed out and the reason under it", () => {
    renderEditors({
      projectAssets: PLOTS,
      generatorRuntimes: { asymptote: { lockedReason: "Drawing this needs an account." } },
    });
    fireEvent.click(screen.getByTestId("explorer-tab-assets"));
    fireEvent.click(screen.getByText("Plot"));
    expect(screen.getByTestId("code-editor")).toHaveValue("draw();");
    const preview = screen.getByTestId("asset-preview");
    expect(within(preview).getByRole("button", { name: "Preview" })).toBeDisabled();
    expect(screen.getByTestId("generated-asset-unavailable")).toHaveTextContent("Drawing this needs an account.");
  });
});
