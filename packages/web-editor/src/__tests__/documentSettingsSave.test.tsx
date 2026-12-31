/**
 * What `Editors` does with the document settings: which of the host's callbacks
 * a Save reaches, and that it reaches no others.
 *
 * @vitest-environment jsdom
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Editors from "../components/Editors";
import type { EditorContentChange } from "../types/editor";

vi.mock("../components/CodeEditor", () => ({ __esModule: true, default: () => null }));

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

const DOCINFO = "<docinfo>\n  <initialism>A</initialism>\n</docinfo>";

const openSettings = async () => {
  const onContentChange = vi.fn<(change: EditorContentChange) => void>();
  const onLanguageChange = vi.fn();
  const onUseCommonDocinfoChange = vi.fn();
  const user = userEvent.setup();
  render(
    <Editors
      divisions={[
        { id: "1", xmlId: "doc", title: "Main", type: "article", sourceFormat: "pretext", source: "<p>Hello.</p>" },
      ]}
      rootDivisionId="doc"
      projectType="article"
      title="Doc"
      docinfo={DOCINFO}
      commonDocinfo="<docinfo><macros>\newcommand{\Q}{q}</macros></docinfo>"
      useCommonDocinfo={false}
      projectDescription="All about whippets."
      topBar={{}}
      onContentChange={onContentChange}
      onLanguageChange={onLanguageChange}
      onUseCommonDocinfoChange={onUseCommonDocinfoChange}
    />,
  );
  const open = async () => {
    await user.click(screen.getByRole("button", { name: "File" }));
    await user.click(screen.getByRole("menuitem", { name: "Document Settings…" }));
  };
  await open();
  return { user, open, onContentChange, onLanguageChange, onUseCommonDocinfoChange };
};
const save = () => screen.getByRole("button", { name: "Save" });

describe("saving the document settings", () => {
  it("reports the docinfo against the root division, and closes", async () => {
    const { user, open, onContentChange, onLanguageChange, onUseCommonDocinfoChange } = await openSettings();
    fireEvent.change(screen.getByLabelText("Short title"), { target: { value: "B" } });
    await user.click(save());
    expect(onContentChange).toHaveBeenCalledOnce();
    expect(onContentChange.mock.calls[0][0]).toMatchObject({
      xmlId: "doc",
      docinfo: "<docinfo>\n  <initialism>B</initialism>\n</docinfo>",
      useCommonDocinfo: false,
    });
    expect(onLanguageChange).not.toHaveBeenCalled();
    expect(onUseCommonDocinfoChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    await open();
    expect(screen.getByLabelText("Short title")).toHaveValue("B");
  });

  it("reports the language on its own", async () => {
    const { user, open, onContentChange, onLanguageChange } = await openSettings();
    await user.selectOptions(screen.getByLabelText("Language"), "fr-FR");
    await user.click(save());
    expect(onLanguageChange).toHaveBeenCalledExactlyOnceWith("fr-FR");
    expect(onContentChange).not.toHaveBeenCalled();

    await open();
    expect(screen.getByLabelText("Language")).toHaveValue("fr-FR");
  });

  it("reports a switch to the shared settings, leaving the project's own as they were", async () => {
    const { user, onContentChange, onUseCommonDocinfoChange } = await openSettings();
    await user.click(screen.getByRole("checkbox", { name: /Use my shared/ }));
    await user.click(save());
    expect(onUseCommonDocinfoChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(onContentChange.mock.calls[0][0]).toMatchObject({ docinfo: DOCINFO, useCommonDocinfo: true });
  });

  it("offers the host's description of the project", async () => {
    const { user } = await openSettings();
    await user.click(screen.getByRole("button", { name: "Use the project's description" }));
    expect(screen.getByLabelText("Description")).toHaveValue("All about whippets.");
  });
});
