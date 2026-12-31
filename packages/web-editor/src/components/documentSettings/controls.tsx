import type { ReactNode } from "react";
import { Editor } from "@monaco-editor/react";
import clsx from "clsx";
import type { Choice } from "../../docinfo/options";
import { normalizeLineEndings } from "../../lineEndings";
import { FIELD_CONTROL_CLASSES, SettingsNote } from "../settings/settingsUi";
import { asymptoteConfig } from "../editorConfigs/asymptoteConfig";
import { texConfig } from "../editorConfigs/texConfig";

/** The controls the Document Settings panels are laid out with. */

interface RowProps {
  id: string;
  label: string;
  note?: ReactNode;
  error?: string;
  children: ReactNode;
}

/** A label beside its control, or above it where the dialog is narrow. */
export const Row = ({ id, label, note, error, children }: RowProps) => (
  <div className="grid gap-x-4 gap-y-1 sm:grid-cols-[11rem_1fr] text-[0.85rem]">
    <label htmlFor={id} className="pt-1 font-semibold text-slate-700">
      {label}
    </label>
    <div className="flex min-w-0 flex-col items-start gap-1">
      {children}
      {error ? (
        <div id={`${id}-error`} role="alert">
          <SettingsNote tone="error">{error}</SettingsNote>
        </div>
      ) : null}
      {note ? <SettingsNote>{note}</SettingsNote> : null}
    </div>
  </div>
);

export const SectionHeading = ({ children }: { children: ReactNode }) => (
  <h3 className="m-0 mt-2 border-b border-slate-200 pb-1 text-[0.95rem] font-semibold text-slate-900">{children}</h3>
);

interface FieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  note?: ReactNode;
  error?: string;
  disabled?: boolean;
}

const invalid = (id: string, error: string | undefined) =>
  error ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {};

export const TextRow = ({
  placeholder,
  short,
  lines,
  after,
  ...field
}: FieldProps & {
  placeholder?: string;
  /** For a value of a few characters. */
  short?: boolean;
  /** Makes it a text area of this many lines. */
  lines?: number;
  after?: ReactNode;
}) => {
  const { id, label, value, onChange, note, error, disabled } = field;
  const shared = {
    id,
    value,
    placeholder,
    disabled,
    className: clsx(FIELD_CONTROL_CLASSES, short && "max-w-[12rem]"),
    ...invalid(id, error),
  };
  return (
    <Row id={id} label={label} note={note} error={error}>
      {lines ? (
        <textarea {...shared} rows={lines} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input {...shared} type="text" onChange={(e) => onChange(e.target.value)} />
      )}
      {after}
    </Row>
  );
};

/**
 * A choice of values, the first being to leave the setting out. A value that is
 * not among them — the XML can hold any — is shown as itself.
 */
export const SelectRow = ({
  choices,
  unset,
  ...field
}: FieldProps & {
  choices: readonly Choice[];
  /** What leaving it out means; without one, there is always a value. */
  unset?: string;
}) => {
  const { id, label, value, onChange, note, error, disabled } = field;
  const isOther = value !== "" && !choices.some((choice) => choice.value === value);
  return (
    <Row id={id} label={label} note={note} error={error}>
      <select
        id={id}
        className={clsx(FIELD_CONTROL_CLASSES, "max-w-[26rem]")}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        {...invalid(id, error)}
      >
        {unset !== undefined ? <option value="">{unset}</option> : null}
        {isOther ? <option value={value}>{value}</option> : null}
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
    </Row>
  );
};

export type CodeLanguage = "tex" | "asymptote" | "xml";

// Registering a language again changes nothing, so this need not ask whether the
// code editor already has.
const registerSyntax = (monaco: unknown) => {
  const context = { isRemoteChange: () => false, getWrapperBefore: () => [] };
  texConfig.registerMonacoExtensions?.(monaco, undefined, context);
  asymptoteConfig.registerMonacoExtensions?.(monaco, undefined, context);
};

/** An editor for a piece of code, filling its box. */
export const CodeBox = ({
  name,
  language,
  value,
  onChange,
  disabled,
  className,
}: {
  /** What it holds, for a screen reader and to tell one box's text from another's. */
  name: string;
  language: CodeLanguage;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) => (
  <div className={clsx("w-full overflow-hidden rounded-[3px] border border-slate-300 bg-white", className)}>
    <Editor
      key={name}
      height="100%"
      language={language}
      value={value}
      beforeMount={registerSyntax}
      onChange={(next) => onChange(normalizeLineEndings(next ?? ""))}
      options={{
        ariaLabel: name,
        automaticLayout: true,
        fontSize: 13,
        lineNumbers: "on",
        minimap: { enabled: false },
        padding: { top: 8, bottom: 8 },
        readOnly: disabled,
        scrollBeyondLastLine: false,
        tabSize: 2,
        wordWrap: "on",
      }}
    />
  </div>
);
