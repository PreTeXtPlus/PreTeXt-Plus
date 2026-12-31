import { useState } from "react";
import clsx from "clsx";
import {
  macroWarnings,
  type DocumentField,
  type DocumentSettings,
  type MathPackage,
  type Rename,
  type SettingsProblems,
} from "../../docinfo/documentSettings";
import { KNOWN_PACKAGES, PROGRAM_LANGUAGES, RENAMEABLE, XREF_STYLES } from "../../docinfo/options";
import { DEFAULT_LATEX_IMAGE_PREAMBLE } from "../../sectionUtils";
import { LANGUAGES } from "../../languages";
import type { RootDivisionType } from "../../types/sections";
import { FIELD_CONTROL_CLASSES, SettingsButton, SettingsNote } from "../settings/settingsUi";
import { CodeBox, SectionHeading, SelectRow, TextRow, type CodeLanguage } from "./controls";

/** What a panel shows and how it says that something in it changed. */
export interface PanelProps {
  settings: DocumentSettings;
  onField: (field: DocumentField, value: string) => void;
  onPackages: (packages: MathPackage[]) => void;
  onRenames: (renames: Rename[]) => void;
  problems: SettingsProblems;
  /** Nothing here can be edited: the settings are the shared ones. */
  locked: boolean;
}

const REPEATED_NOTE = "This is written more than once, so it can only be changed under Edit as XML.";

/** The props of the control for one field of the docinfo. */
const fieldProps = ({ settings, onField, problems, locked }: PanelProps, field: DocumentField) => {
  const isRepeated = settings.repeated.has(field);
  return {
    id: `document-settings-${field}`,
    value: settings.fields[field],
    onChange: (value: string) => onField(field, value),
    error: problems.fields[field] ?? (isRepeated && !locked ? REPEATED_NOTE : undefined),
    disabled: locked || isRepeated,
  };
};

const LANGUAGE_CHOICES = LANGUAGES.map(({ code, label }) => ({ value: code, label }));

export const GeneralPanel = ({
  language,
  onLanguage,
  rootType,
  projectDescription = "",
  defaultBlurb,
  ...panel
}: PanelProps & {
  language: string;
  onLanguage: (language: string) => void;
  rootType?: RootDivisionType;
  /** The host's own description of the project, offered as the document's. */
  projectDescription?: string;
  /** What a document says of itself until its author writes a description. */
  defaultBlurb?: string;
}) => {
  const { fields } = panel.settings;
  const description = fieldProps(panel, "blurb");
  const offered = projectDescription.trim();
  return (
    <>
      <SelectRow
        id="document-settings-language"
        label="Language"
        value={language}
        onChange={onLanguage}
        choices={LANGUAGE_CHOICES}
        note="The language you are writing in. Words PreTeXt adds, such as “Theorem” and “Figure”, are in it too."
      />
      <TextRow
        {...description}
        label="Description"
        lines={3}
        placeholder={defaultBlurb}
        note="A sentence or two, shown with a link to your site on social media. Plain text only."
        after={
          offered && offered !== fields.blurb.trim() && !description.disabled ? (
            <SettingsButton onClick={() => panel.onField("blurb", offered)}>Use the project's description</SettingsButton>
          ) : null
        }
      />
      <TextRow
        {...fieldProps(panel, "initialism")}
        label="Short title"
        short
        placeholder="FCLA"
        note="An abbreviation of the title, put first on the reader's browser tab."
      />
      {rootType === "slideshow" || fields.slideAlignment ? (
        <SelectRow
          {...fieldProps(panel, "slideAlignment")}
          label="Slide content"
          unset="At the top of the slide (default)"
          choices={[
            { value: "top", label: "At the top of the slide" },
            { value: "middle", label: "In the middle of the slide" },
            { value: "bottom", label: "At the bottom of the slide" },
          ]}
        />
      ) : null}
      {rootType === "book" || fields.biographies ? (
        <SelectRow
          {...fieldProps(panel, "biographies")}
          label="Author biographies"
          unset="On the copyright page (default)"
          choices={[
            { value: "short", label: "On the copyright page" },
            { value: "long", label: "On pages of their own" },
          ]}
          note="In a PDF, where the biographies in the front matter go."
        />
      ) : null}
      <SectionHeading>Catalog</SectionHeading>
      <SettingsNote>
        For services that keep track of a document from one edition to the next, such as Runestone. Most documents need
        none of these.
      </SettingsNote>
      <TextRow
        {...fieldProps(panel, "documentId")}
        label="Document ID"
        placeholder="fauna-guide"
        note="Choose something no other document would use, and don't change it once the document is published."
      />
      <TextRow {...fieldProps(panel, "edition")} label="Edition" short placeholder="2" />
      <TextRow
        {...fieldProps(panel, "shelf")}
        label="Shelf"
        short
        placeholder="Mathematics"
        note="The subject Runestone lists the book under."
      />
    </>
  );
};

const RowProblem = ({ children }: { children?: string }) =>
  children ? (
    <div role="alert" className="col-span-full">
      <SettingsNote tone="error">{children}</SettingsNote>
    </div>
  ) : null;

const MATHJAX_EXTENSIONS_URL = "https://docs.mathjax.org/en/latest/input/tex/extensions/index.html";

export const MathPanel = (panel: PanelProps) => {
  const { settings, onPackages, problems, locked } = panel;
  const { packages } = settings;
  const macros = fieldProps(panel, "macros");
  const warnings = locked ? [] : macroWarnings(macros.value);
  const change = (index: number, next: MathPackage) => onPackages(packages.map((p, i) => (i === index ? next : p)));
  return (
    <>
      <SectionHeading>Macros</SectionHeading>
      <SettingsNote>
        Shortcuts for math you use often, available everywhere in the document. Define each with \newcommand, on a line
        of its own.
      </SettingsNote>
      <CodeBox
        name="Math macros"
        language="tex"
        className="h-56 shrink-0"
        value={macros.value}
        onChange={macros.onChange}
        disabled={macros.disabled}
      />
      {macros.error ? <SettingsNote tone="error">{macros.error}</SettingsNote> : null}
      {warnings.map((warning) => (
        <SettingsNote key={warning} tone="warning">
          {warning}
        </SettingsNote>
      ))}
      <SectionHeading>Packages</SectionHeading>
      <SettingsNote>
        LaTeX packages your math needs beyond the usual ones. A PDF uses the LaTeX package; a web page uses the MathJax
        extension, nearly always of the same name. Leave that one blank if{" "}
        <a href={MATHJAX_EXTENSIONS_URL} target="_blank" rel="noreferrer" className="text-[#0e639c] underline">
          MathJax has none
        </a>
        .
      </SettingsNote>
      <datalist id="document-settings-packages">
        {KNOWN_PACKAGES.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      {packages.map((pkg, i) => (
        <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
          <input
            aria-label={`LaTeX package ${i + 1}`}
            className={clsx(FIELD_CONTROL_CLASSES, "font-mono")}
            list="document-settings-packages"
            placeholder="LaTeX package"
            value={pkg.latex}
            disabled={locked}
            // The two names are the same until the author makes them differ.
            onChange={(e) => {
              const latex = e.target.value.trim();
              change(i, { latex, mathjax: pkg.mathjax === pkg.latex ? latex : pkg.mathjax });
            }}
          />
          <input
            aria-label={`MathJax extension ${i + 1}`}
            className={clsx(FIELD_CONTROL_CLASSES, "font-mono")}
            placeholder="MathJax extension"
            value={pkg.mathjax}
            disabled={locked}
            onChange={(e) => change(i, { ...pkg, mathjax: e.target.value.trim() })}
          />
          <SettingsButton
            aria-label={`Remove package ${i + 1}`}
            disabled={locked}
            onClick={() => onPackages(packages.filter((_, j) => j !== i))}
          >
            Remove
          </SettingsButton>
          <RowProblem>{problems.packages[i]}</RowProblem>
        </div>
      ))}
      <div>
        <SettingsButton disabled={locked} onClick={() => onPackages([...packages, { latex: "", mathjax: "" }])}>
          Add a package
        </SettingsButton>
      </div>
      <SectionHeading>Equations</SectionHeading>
      <SelectRow
        {...fieldProps(panel, "numberEquations")}
        label="Number"
        unset="Only equations marked for it (default)"
        choices={[
          { value: "yes", label: "Every displayed equation" },
          { value: "no", label: "Only equations marked for it" },
        ]}
        note="Either way, number=&quot;yes&quot; or number=&quot;no&quot; on an equation decides for that one."
      />
    </>
  );
};

type PreambleField = "latexPreamble" | "asymptotePreamble" | "prefigurePreamble";
const PREAMBLES: readonly { field: PreambleField; label: string; language: CodeLanguage; note: string }[] = [
  {
    field: "latexPreamble",
    label: "TikZ and LaTeX",
    language: "tex",
    note: `Extra LaTeX setup for TikZ and other LaTeX images, such as \\usetikzlibrary. ${DEFAULT_LATEX_IMAGE_PREAMBLE} is already included.`,
  },
  {
    field: "asymptotePreamble",
    label: "Asymptote",
    language: "asymptote",
    note: "Asymptote code that goes ahead of every Asymptote image, such as import graph;",
  },
  {
    field: "prefigurePreamble",
    label: "PreFigure",
    language: "xml",
    note: "PreFigure elements, as XML, that every diagram can use. They are there when the project is built; the picture drawn as you type doesn't have them yet.",
  },
];

export const ImagesPanel = (panel: PanelProps) => {
  const { fields } = panel.settings;
  // Opens on a preamble there is something in, if only one.
  const [open, setOpen] = useState<PreambleField>(
    () => PREAMBLES.find(({ field }) => fields[field].trim())?.field ?? "latexPreamble",
  );
  const failing = PREAMBLES.find(({ field }) => panel.problems.fields[field]);
  const shown = PREAMBLES.find(({ field }) => field === open)!;
  const preamble = fieldProps(panel, open);
  return (
    <>
      <SectionHeading>Size</SectionHeading>
      <SettingsNote>For every image that doesn't say its own.</SettingsNote>
      <TextRow {...fieldProps(panel, "imageWidth")} label="Width" short placeholder="100%" note="A percentage of the width of the text." />
      <TextRow
        {...fieldProps(panel, "imageMargins")}
        label="Margins"
        short
        placeholder="auto"
        note="The space on the left and right, as percentages: 5% 15%. Centered if you leave it blank."
      />
      <SectionHeading>Preambles</SectionHeading>
      <SettingsNote>Setup shared by all the images you write as code.</SettingsNote>
      <div role="group" aria-label="Preamble" className="flex flex-wrap gap-1.5">
        {PREAMBLES.map(({ field, label }) => (
          <SettingsButton
            key={field}
            variant={field === open ? "primary" : "default"}
            aria-pressed={field === open}
            onClick={() => setOpen(field)}
          >
            {label}
            {fields[field].trim() ? " •" : ""}
          </SettingsButton>
        ))}
      </div>
      <SettingsNote>{shown.note}</SettingsNote>
      <CodeBox
        key={open}
        name={`${shown.label} preamble`}
        language={shown.language}
        className="h-56 shrink-0"
        value={preamble.value}
        onChange={preamble.onChange}
        disabled={preamble.disabled}
      />
      {preamble.error || failing ? (
        <div role="alert">
          <SettingsNote tone="error">
            {preamble.error ?? `${failing!.label}: ${panel.problems.fields[failing!.field]}`}
          </SettingsNote>
        </div>
      ) : null}
    </>
  );
};

const languageLabel = (code: string) => LANGUAGES.find((l) => l.code === code)?.label ?? code;
const isListed = (element: string) => RENAMEABLE.some(({ choices }) => choices.some((c) => c.value === element));

export const NamesPanel = (panel: PanelProps) => {
  const { settings, onRenames, problems, locked } = panel;
  const { renames } = settings;
  const change = (index: number, next: Partial<Rename>) =>
    onRenames(renames.map((r, i) => (i === index ? { ...r, ...next } : r)));
  return (
    <>
      <SectionHeading>Cross-references</SectionHeading>
      <SelectRow
        {...fieldProps(panel, "xrefText")}
        label="Look like"
        unset="Theorem 5.2 (default)"
        choices={XREF_STYLES}
        note="What a reader sees for an <xref> to Theorem 5.2, “Euclid”. One that has its own text attribute keeps it. Settle this early: your sentences are written around these words."
      />
      <SectionHeading>Names</SectionHeading>
      <SettingsNote>
        Call something by another name wherever PreTeXt prints it, in headings and cross-references alike. For instance,
        make every Activity a “Laboratory”.
      </SettingsNote>
      {renames.map((rename, i) => (
        <div key={i} className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2">
          <select
            aria-label={`Element to rename ${i + 1}`}
            className={FIELD_CONTROL_CLASSES}
            value={rename.element}
            disabled={locked}
            onChange={(e) => change(i, { element: e.target.value })}
          >
            <option value="">Choose…</option>
            {rename.element && !isListed(rename.element) ? (
              <option value={rename.element}>{rename.element}</option>
            ) : null}
            {RENAMEABLE.map(({ group, choices }) => (
              <optgroup key={group} label={group}>
                {choices.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <span aria-hidden="true" className="text-slate-500">
            →
          </span>
          <input
            aria-label={`New name ${i + 1}`}
            className={FIELD_CONTROL_CLASSES}
            placeholder="New name"
            value={rename.name}
            disabled={locked}
            onChange={(e) => change(i, { name: e.target.value })}
          />
          <SettingsButton
            aria-label={`Remove name ${i + 1}`}
            disabled={locked}
            onClick={() => onRenames(renames.filter((_, j) => j !== i))}
          >
            Remove
          </SettingsButton>
          {rename.lang ? (
            <span className="col-span-full text-[0.72rem] text-slate-500">
              Only where the language is {languageLabel(rename.lang)}
            </span>
          ) : null}
          <RowProblem>{problems.renames[i]}</RowProblem>
        </div>
      ))}
      <div>
        <SettingsButton
          disabled={locked}
          onClick={() => onRenames([...renames, { element: "", lang: "", name: "" }])}
        >
          Rename something
        </SettingsButton>
      </div>
    </>
  );
};

export const CodePanel = (panel: PanelProps) => (
  <>
    <SettingsNote>For every program that doesn't say its own.</SettingsNote>
    <SelectRow
      {...fieldProps(panel, "programLanguage")}
      label="Language"
      unset="None"
      choices={PROGRAM_LANGUAGES}
      note="What a <program> is written in, for its colors and, if readers can run it, for running it."
    />
    <SelectRow
      {...fieldProps(panel, "parsonsLanguage")}
      label="Parsons problems"
      unset="The same language"
      choices={[{ value: "natural", label: "Ordinary writing, not code" }, ...PROGRAM_LANGUAGES]}
    />
    <SectionHeading>Programs readers can run</SectionHeading>
    <SelectRow
      {...fieldProps(panel, "programDownload")}
      label="Download button"
      unset="No (default)"
      choices={[
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
      ]}
    />
    <TextRow
      {...fieldProps(panel, "programTimeLimit")}
      label="Time limit"
      short
      placeholder="25000"
      note="How long a program may run, in milliseconds."
    />
    <TextRow {...fieldProps(panel, "compilerArgs")} label="Compiler options" placeholder="-Wall, -std=c++17" note="Separated by commas." />
    <TextRow {...fieldProps(panel, "linkerArgs")} label="Linker options" placeholder="-lm" note="For C and C++." />
    <TextRow {...fieldProps(panel, "interpreterArgs")} label="Interpreter options" note="For Java, Octave, and Python run on Runestone." />
  </>
);
