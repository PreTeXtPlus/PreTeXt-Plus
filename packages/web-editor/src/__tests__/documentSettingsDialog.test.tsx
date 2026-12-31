// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DocumentSettingsDialog, {
  type DocumentSettingsDialogProps,
  type DocumentSettingsValue,
} from "../components/documentSettings/DocumentSettingsDialog";
import { docinfoProblem } from "../docinfo/docinfoXml";

vi.mock("@monaco-editor/react", () => ({
  Editor: ({
    value,
    onChange,
    options,
  }: {
    value: string;
    onChange: (value: string) => void;
    options: { ariaLabel: string; readOnly?: boolean };
  }) => (
    <textarea
      aria-label={options.ariaLabel}
      readOnly={options.readOnly}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

const BLURB = "A document authored using PreTeXt.Plus.";
const NEW_PROJECT = `<docinfo>\n<!-- Edit this -->\n<blurb>\n    A document authored\n    using PreTeXt.Plus.\n</blurb>\n</docinfo>\n`;

const open = (props: Partial<DocumentSettingsDialogProps> = {}) => {
  const onSave = vi.fn<(value: DocumentSettingsValue) => void>();
  const onClose = vi.fn();
  const all: DocumentSettingsDialogProps = {
    docinfo: NEW_PROJECT,
    language: "en-US",
    useCommonDocinfo: false,
    rootType: "article",
    defaultBlurb: BLURB,
    onSave,
    onClose,
    ...props,
  };
  const { rerender, unmount } = render(<DocumentSettingsDialog {...all} />);
  return {
    onSave,
    onClose,
    user: userEvent.setup(),
    again: (next: Partial<DocumentSettingsDialogProps>) => rerender(<DocumentSettingsDialog {...all} {...next} />),
    unmount,
    saved: () => onSave.mock.calls[0][0],
  };
};
const tab = (name: string) => screen.getByRole("tab", { name: new RegExp(`^${name}`) });
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name });

afterEach(() => vi.restoreAllMocks());

describe("DocumentSettingsDialog", () => {
  it("saves the language, and leaves a docinfo nobody touched alone", async () => {
    const { user, saved } = open();
    await user.selectOptions(screen.getByLabelText("Language"), "fr-FR");
    await user.click(button("Save"));
    expect(saved()).toEqual({ docinfo: NEW_PROJECT, language: "fr-FR", useCommonDocinfo: false });
  });

  it("closes without a save when nothing changed", async () => {
    const { user, onSave, onClose } = open();
    await user.click(button("Save"));
    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("saves macros with an ampersand so that they are there the next time", async () => {
    const macros = "\\newcommand{\\pair}[2]{\\begin{pmatrix}#1 & #2\\end{pmatrix}}";
    const { user, saved, unmount } = open();
    await user.click(tab("Math"));
    type("Math macros", macros);
    await user.click(button("Save"));
    expect(docinfoProblem(saved().docinfo)).toBeNull();
    expect(saved().docinfo).toContain("<!-- Edit this -->");

    unmount();
    open({ docinfo: saved().docinfo });
    await user.click(tab("Math"));
    expect(screen.getByLabelText("Math macros")).toHaveValue(macros);
  });

  it("recovers macros that were saved broken, and offers to keep the repair", async () => {
    const { user, saved } = open({ docinfo: "<docinfo>\n  <macros>\\newcommand{\\a}{x & y}</macros>\n</docinfo>" });
    expect(screen.getByText(/saved incorrectly/)).toBeInTheDocument();
    await user.click(tab("Math"));
    expect(screen.getByLabelText("Math macros")).toHaveValue("\\newcommand{\\a}{x & y}");
    await user.click(button("Save"));
    expect(saved().docinfo).toBe("<docinfo>\n  <macros>\\newcommand{\\a}{x &amp; y}</macros>\n</docinfo>");
  });

  it("shows the description every project starts with as one still to write", async () => {
    const { user, saved } = open({ projectDescription: "All about whippets." });
    const description = screen.getByLabelText("Description");
    expect(description).toHaveValue("");
    expect(description).toHaveAttribute("placeholder", BLURB);
    await user.click(button("Use the project's description"));
    expect(description).toHaveValue("All about whippets.");
    expect(screen.queryByRole("button", { name: "Use the project's description" })).not.toBeInTheDocument();
    await user.click(button("Save"));
    expect(saved().docinfo).toContain("<blurb>All about whippets.</blurb>");
  });

  it("adds packages and names, and takes them away", async () => {
    const { user, saved } = open({ docinfo: '<docinfo>\n  <rename element="hint">Clue</rename>\n</docinfo>' });
    await user.click(tab("Math"));
    await user.click(button("Add a package"));
    await user.type(screen.getByLabelText("LaTeX package 1"), "cancel");
    expect(screen.getByLabelText("MathJax extension 1")).toHaveValue("cancel");
    await user.click(tab("Names"));
    expect(screen.getByLabelText("New name 1")).toHaveValue("Clue");
    await user.click(button("Remove name 1"));
    await user.click(button("Rename something"));
    await user.selectOptions(screen.getByLabelText("Element to rename 1"), "activity");
    await user.type(screen.getByLabelText("New name 1"), "Laboratory");
    await user.click(button("Save"));
    expect(saved().docinfo).toBe(
      '<docinfo>\n  <math-package latex-name="cancel" mathjax-name="cancel"/>\n  <rename element="activity">Laboratory</rename>\n</docinfo>',
    );
  });

  it("goes to what is wrong instead of saving it", async () => {
    const { user, onSave } = open();
    await user.click(tab("Images"));
    type("Width", "60");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(tab("General"));
    await user.click(button("Save"));
    expect(onSave).not.toHaveBeenCalled();
    expect(tab("Images")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Width")).toHaveAccessibleDescription(/percentage/);
    type("Width", "60%");
    await user.click(button("Save"));
    expect(onSave).toHaveBeenCalledOnce();
  });

  it("keeps a collaborator's change made while it was open", async () => {
    const { user, again, saved } = open({ docinfo: "<docinfo>\n  <initialism>A</initialism>\n</docinfo>" });
    await user.click(tab("Images"));
    type("Width", "50%");
    again({ docinfo: "<docinfo>\n  <initialism>A</initialism>\n  <macros>theirs</macros>\n</docinfo>" });
    await user.click(button("Save"));
    expect(saved().docinfo).toContain("<macros>theirs</macros>");
    expect(saved().docinfo).toContain('<images width="50%"/>');
  });

  it("offers what only one kind of document has to that kind", () => {
    open({ rootType: "slideshow" });
    expect(screen.getByLabelText("Slide content")).toBeInTheDocument();
    expect(screen.queryByLabelText("Author biographies")).not.toBeInTheDocument();
  });

  describe("as XML", () => {
    const XML = "Document settings as XML";

    it("carries unsaved work from the settings to the XML and back", async () => {
      const { user, saved } = open({ docinfo: "" });
      type("Short title", "FCLA");
      await user.click(button("Edit as XML"));
      expect(screen.getByLabelText(XML)).toHaveValue("<docinfo>\n  <initialism>FCLA</initialism>\n</docinfo>");
      type(XML, '<docinfo>\n  <initialism>FCLB</initialism>\n  <logo source="x.png" llx="1" lly="1"/>\n</docinfo>');
      await user.click(button("Back to settings"));
      expect(screen.getByLabelText("Short title")).toHaveValue("FCLB");
      type("Short title", "FCLC");
      await user.click(button("Save"));
      expect(saved().docinfo).toBe(
        '<docinfo>\n  <initialism>FCLC</initialism>\n  <logo source="x.png" llx="1" lly="1"/>\n</docinfo>',
      );
    });

    it("won't leave or save XML that does not parse", async () => {
      const { user, onSave } = open();
      await user.click(button("Edit as XML"));
      type(XML, "<docinfo><macros>a & b</docinfo>");
      await user.click(button("Back to settings"));
      expect(screen.getByRole("alert")).toBeInTheDocument();
      await user.click(button("Save"));
      expect(onSave).not.toHaveBeenCalled();
      expect(screen.getByLabelText(XML)).toHaveValue("<docinfo><macros>a & b</docinfo>");
    });

    it("is where a docinfo beyond repair opens", async () => {
      const { user, saved } = open({ docinfo: "<docinfo><rename></docinfo>" });
      expect(screen.getByLabelText(XML)).toHaveValue("<docinfo><rename></docinfo>");
      expect(screen.getByRole("alert")).toBeInTheDocument();
      type(XML, "<docinfo/>");
      await user.click(button("Save"));
      expect(saved().docinfo).toBe("<docinfo/>");
    });

    it("says what has no effect there, and whose change it would replace", async () => {
      const { user, again } = open();
      await user.click(button("Edit as XML"));
      type(XML, '<docinfo><brandlogo source="x"/></docinfo>');
      expect(screen.getByText(/build settings/)).toBeInTheDocument();
      again({ docinfo: "<docinfo><macros>theirs</macros></docinfo>" });
      expect(screen.getByText(/Someone else changed/)).toBeInTheDocument();
    });
  });

  describe("closing", () => {
    it("asks first when there is something to lose", async () => {
      const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
      const { user, onClose } = open();
      type("Short title", "X");
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).not.toHaveBeenCalled();
      await user.click(button("Cancel"));
      expect(onClose).toHaveBeenCalledOnce();
      expect(confirm).toHaveBeenCalledTimes(2);
    });

    it("does not when there is not", () => {
      const confirm = vi.spyOn(window, "confirm");
      const { onClose } = open({ docinfo: "<docinfo><macros>a & b</macros></docinfo>" });
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledOnce();
      expect(confirm).not.toHaveBeenCalled();
    });
  });

  describe("with shared settings", () => {
    const commonDocinfo = '<docinfo><macros>\\newcommand{\\Q}{q}</macros></docinfo>';

    it("shows them, locked, for a project that uses them", async () => {
      const { user, saved } = open({ commonDocinfo, useCommonDocinfo: true });
      await user.click(tab("Math"));
      expect(screen.getByLabelText("Math macros")).toHaveValue("\\newcommand{\\Q}{q}");
      expect(screen.getByLabelText("Math macros")).toHaveAttribute("readonly");
      expect(screen.queryByRole("button", { name: "Edit as XML" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("checkbox"));
      expect(screen.getByLabelText("Math macros")).toHaveValue("");
      await user.click(button("Save"));
      expect(saved()).toEqual({ docinfo: NEW_PROJECT, language: "en-US", useCommonDocinfo: false });
    });

    it("copies them in on request", async () => {
      const { user, saved } = open({ commonDocinfo, docinfo: "<docinfo><macros>\\newcommand{\\R}{r}</macros></docinfo>" });
      await user.click(button("Copy in my shared macros and preamble"));
      await user.click(button("Save"));
      expect(saved().docinfo).toBe("<docinfo><macros>\n\\newcommand{\\R}{r}\n\\newcommand{\\Q}{q}\n</macros></docinfo>");
    });

    it("does not offer the ones every account starts with, which hold nothing", () => {
      const { unmount } = open({ commonDocinfo: NEW_PROJECT });
      expect(within(screen.getByRole("dialog")).queryByText(/my shared/)).not.toBeInTheDocument();
      unmount();
      // Unless the project is using them, when this is the way out.
      open({ commonDocinfo: NEW_PROJECT, useCommonDocinfo: true });
      expect(screen.getByRole("checkbox")).toBeChecked();
    });
  });
});
