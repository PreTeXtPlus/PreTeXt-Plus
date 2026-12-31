import { useCallback, useEffect, useRef, useState } from "react";
import {
  applySettingsChanges,
  docinfoNotices,
  hasProblems,
  hasSharedSettings,
  mergeSharedSettings,
  readDocumentSettings,
  settingsChanges,
  settingsProblems,
  type DocumentSettings,
  type SettingsProblems,
} from "../../docinfo/documentSettings";
import { docinfoProblem, repairDocinfo } from "../../docinfo/docinfoXml";
import type { RootDivisionType } from "../../types/sections";
import {
  Dialog,
  DialogActions,
  DialogButton,
  DialogCheckboxRow,
  DialogClose,
  DialogCommonModeBanner,
  DialogCopy,
  DialogHeader,
  DialogLinkButton,
  DialogOverlay,
  DialogTab,
  DialogTabBar,
  DialogTitle,
} from "../Dialog";
import { SettingsNote } from "../settings/settingsUi";
import { CodeBox } from "./controls";
import { problemsOn, type PanelId } from "./panelFields";
import { CodePanel, GeneralPanel, ImagesPanel, MathPanel, NamesPanel, type PanelProps } from "./panels";

export interface DocumentSettingsValue {
  /** The project's `<docinfo>` element, or `""` for none. */
  docinfo: string;
  /** The document's language, a BCP-47 code. */
  language: string;
  /** Whether the project uses the user's shared docinfo in place of its own. */
  useCommonDocinfo: boolean;
}

export interface DocumentSettingsDialogProps extends DocumentSettingsValue {
  /** The user's shared docinfo, which a project can use or copy from. */
  commonDocinfo?: string;
  /** Decides which settings are of any use: a slideshow has slides, a book biographies. */
  rootType?: RootDivisionType;
  /** The host's description of the project, offered as the document's. */
  projectDescription?: string;
  /** The description a new document starts with, which stands for not having written one. */
  defaultBlurb?: string;
  /** Called on Save, and only when something changed. */
  onSave: (value: DocumentSettingsValue) => void;
  onClose: () => void;
}

const TABS: readonly { id: PanelId; label: string }[] = [
  { id: "general", label: "General" },
  { id: "math", label: "Math" },
  { id: "images", label: "Images" },
  { id: "names", label: "Names & references" },
  { id: "code", label: "Code" },
];

const NO_PROBLEMS: SettingsProblems = { fields: {}, packages: {}, renames: {} };
const squish = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * The document's settings: its `<docinfo>`, and its language, which PreTeXt keeps
 * on the root element. Two views of one thing, as the build settings are: tabs of
 * controls, and the XML for whatever they don't offer. Going from one to the other
 * takes unsaved work along, and nothing is saved until Save.
 */
const DocumentSettingsDialog = ({
  docinfo,
  language: savedLanguage,
  useCommonDocinfo,
  commonDocinfo = "",
  rootType,
  projectDescription,
  defaultBlurb,
  onSave,
  onClose,
}: DocumentSettingsDialogProps) => {
  // A description nobody wrote is shown as one still to write.
  const read = (xml: string): DocumentSettings => {
    const settings = readDocumentSettings(xml);
    return defaultBlurb && squish(settings.fields.blurb) === squish(defaultBlurb)
      ? { ...settings, fields: { ...settings.fields, blurb: "" } }
      : settings;
  };

  const [opened] = useState(() => {
    const repaired = repairDocinfo(docinfo);
    return { docinfo, xml: repaired, problem: docinfoProblem(repaired) };
  });
  const isRepaired = opened.xml !== opened.docinfo;

  // What the controls were filled in from, and what they say now.
  const [base, setBase] = useState(() => ({ xml: opened.xml, settings: read(opened.xml) }));
  const [settings, setSettings] = useState(base.settings);
  const [language, setLanguage] = useState(savedLanguage);
  const [useCommon, setUseCommon] = useState(useCommonDocinfo);
  const [tab, setTab] = useState<PanelId>("general");
  // The XML view, when that is the one showing: the text, and what it started as.
  // A docinfo that cannot be read has no other view.
  const [xml, setXml] = useState(() => (opened.problem ? { shown: opened.xml, text: opened.xml } : null));
  const [xmlError, setXmlError] = useState(opened.problem);
  // Problems wait for a Save to be pointed out, so as not to scold a half-typed value.
  const [isChecked, setIsChecked] = useState(false);

  const found = settingsProblems(base.settings, settings);
  const problems = isChecked ? found : NO_PROBLEMS;
  const isXmlTyped = xml !== null && xml.text !== xml.shown;
  const isXmlReplaced = base.xml !== opened.xml || isXmlTyped;

  /** The docinfo as the controls have it. */
  const fromControls = () =>
    applySettingsChanges(
      // Changes made here go into the docinfo as it is by now, which keeps what a
      // collaborator saved meanwhile. XML edited here is the whole of it.
      base.xml === opened.xml ? repairDocinfo(docinfo) : base.xml,
      settingsChanges(base.settings, settings),
    );
  const current = isXmlTyped ? xml.text.trim() : fromControls();
  const isDirty = current !== docinfo || language !== savedLanguage || useCommon !== useCommonDocinfo;

  // Whether the author has anything to lose; a repair they did not ask for is not.
  const hasEdits =
    isXmlReplaced ||
    language !== savedLanguage ||
    useCommon !== useCommonDocinfo ||
    applySettingsChanges(base.xml, settingsChanges(base.settings, settings)) !== base.xml;
  const close = useCallback(() => {
    if (!hasEdits || window.confirm("Close without saving your changes?")) onClose();
  }, [hasEdits, onClose]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      // Monaco takes the Escape that closes its own widgets.
      if (event.key === "Escape" && !event.defaultPrevented) close();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [close]);

  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => dialogRef.current?.focus(), []);

  /** Shows the author what is in the way of a save; false when nothing is. */
  const pointOutProblems = (): boolean => {
    if (!hasProblems(found)) return false;
    setIsChecked(true);
    if (problemsOn(tab, found) === 0) setTab(TABS.find(({ id }) => problemsOn(id, found) > 0)!.id);
    return true;
  };

  const showXml = () => {
    if (pointOutProblems()) return;
    const text = fromControls();
    setXml({ shown: text, text });
    setXmlError(null);
  };

  const showControls = () => {
    if (!xml) return;
    if (isXmlTyped || opened.problem) {
      const text = xml.text.trim();
      const problem = docinfoProblem(text);
      setXmlError(problem);
      if (problem) return;
      const next = read(text);
      setBase({ xml: text, settings: next });
      setSettings(next);
      setIsChecked(false);
    }
    setXml(null);
  };

  const handleSave = () => {
    if (isXmlTyped || (xml && opened.problem)) {
      const problem = docinfoProblem(xml.text);
      setXmlError(problem);
      if (problem) return;
    } else if (pointOutProblems()) return;
    if (isDirty) onSave({ docinfo: current, language, useCommonDocinfo: useCommon });
    else onClose();
  };

  const shared = read(commonDocinfo);
  const hasShared = hasSharedSettings(shared);
  const panel: PanelProps = {
    settings: useCommon ? shared : settings,
    onField: (field, value) => setSettings((s) => ({ ...s, fields: { ...s.fields, [field]: value } })),
    onPackages: (packages) => setSettings((s) => ({ ...s, packages })),
    onRenames: (renames) => setSettings((s) => ({ ...s, renames })),
    problems: useCommon ? NO_PROBLEMS : problems,
    locked: useCommon,
  };
  const notices = xml ? docinfoNotices(xml.text) : [];

  return (
    <DialogOverlay onClick={close}>
      <Dialog
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pretext-plus-document-settings-title"
        className="!w-[min(96%,860px)] !h-[min(94%,820px)] outline-none"
        commonMode={useCommon}
        onClick={(event) => event.stopPropagation()}
      >
        <DialogHeader>
          <div>
            <DialogTitle id="pretext-plus-document-settings-title">Document settings</DialogTitle>
            <DialogCopy>
              {xml
                ? "The document's <docinfo> element, for anything the settings don't offer."
                : "What the whole document is written with, in every format you build."}
            </DialogCopy>
          </div>
          <DialogClose onClick={close} aria-label="Close document settings">
            Close
          </DialogClose>
        </DialogHeader>

        {isRepaired ? (
          <SettingsNote tone="warning">
            Your macros or a preamble had an &amp; or &lt; that was saved incorrectly, which stopped the document from
            building. It's corrected here. Save to keep the correction.
          </SettingsNote>
        ) : null}
        {isXmlReplaced && docinfo !== opened.docinfo ? (
          <SettingsNote tone="warning">
            Someone else changed these settings while you had them open. Saving the XML you edited replaces their change.
          </SettingsNote>
        ) : null}

        {xml ? (
          <>
            {xmlError ? (
              <div role="alert">
                <SettingsNote tone="error">{xmlError}</SettingsNote>
              </div>
            ) : null}
            <CodeBox
              name="Document settings as XML"
              language="xml"
              className="min-h-0 flex-1"
              value={xml.text}
              onChange={(text) => setXml((view) => view && { ...view, text })}
            />
            {notices.map((notice) => (
              <SettingsNote key={notice} tone="warning">
                {notice}
              </SettingsNote>
            ))}
          </>
        ) : (
          <>
            {useCommon ? (
              <DialogCommonModeBanner>
                This project uses your shared macros and preamble, shown here. To change anything but the language, turn
                that off below.
              </DialogCommonModeBanner>
            ) : null}
            <DialogTabBar role="tablist" aria-label="Document settings" className="overflow-x-auto overflow-y-hidden">
              {TABS.map(({ id, label }) => (
                <DialogTab
                  key={id}
                  id={`document-settings-tab-${id}`}
                  role="tab"
                  aria-selected={tab === id}
                  aria-controls="document-settings-panel"
                  active={tab === id}
                  className="mb-0 whitespace-nowrap"
                  onClick={() => setTab(id)}
                >
                  {label}
                  {problemsOn(id, panel.problems) > 0 ? (
                    <span className="ml-1 font-semibold text-red-700" title="Something here needs fixing">
                      !
                    </span>
                  ) : null}
                </DialogTab>
              ))}
            </DialogTabBar>
            <div
              id="document-settings-panel"
              role="tabpanel"
              aria-labelledby={`document-settings-tab-${tab}`}
              // A tab starts at its top, whatever the last one was scrolled to.
              key={tab}
              className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1"
            >
              {tab === "general" ? (
                <GeneralPanel
                  {...panel}
                  language={language}
                  onLanguage={setLanguage}
                  rootType={rootType}
                  projectDescription={projectDescription}
                  defaultBlurb={defaultBlurb && squish(defaultBlurb)}
                />
              ) : null}
              {tab === "math" ? <MathPanel {...panel} /> : null}
              {tab === "images" ? <ImagesPanel {...panel} /> : null}
              {tab === "names" ? <NamesPanel {...panel} /> : null}
              {tab === "code" ? <CodePanel {...panel} /> : null}
            </div>
            {/* Shared settings that hold nothing would only take the document's own away. */}
            {hasShared || useCommonDocinfo ? (
              <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-200 pt-2">
                <DialogCheckboxRow className="!mt-0 !text-[0.82rem]">
                  <input type="checkbox" checked={useCommon} onChange={(e) => setUseCommon(e.currentTarget.checked)} />
                  <span>Use my shared macros and preamble instead</span>
                </DialogCheckboxRow>
                {!useCommon && hasShared ? (
                  <DialogLinkButton onClick={() => setSettings((s) => mergeSharedSettings(s, shared))}>
                    Copy in my shared macros and preamble
                  </DialogLinkButton>
                ) : null}
              </div>
            ) : null}
          </>
        )}

        <DialogActions className="items-center">
          {useCommon && !xml ? null : (
            <DialogLinkButton className="mr-auto" onClick={xml ? showControls : showXml}>
              {xml ? "Back to settings" : "Edit as XML"}
            </DialogLinkButton>
          )}
          <DialogButton variant="secondary" onClick={close}>
            Cancel
          </DialogButton>
          <DialogButton onClick={handleSave}>Save</DialogButton>
        </DialogActions>
      </Dialog>
    </DialogOverlay>
  );
};

export default DocumentSettingsDialog;
