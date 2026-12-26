import {
  useEffect,
  useState,
  useRef,
  useCallback,
  useMemo,
  forwardRef,
  useImperativeHandle,
} from "react";
import clsx from "clsx";
import { postToIframe } from "./postToIframe";
import {
  applyPrintPreview,
  applyRevealView,
  cursorOutsideSubtree,
  describePreviewError,
  findEntryById,
  findEntryForLine,
  findWellformednessErrorLine,
  isLocalPreviewAvailable,
  parsePreviewPage,
  patchPreviewPage,
  previewThemeMessage,
  subtreeExtent,
  WHOLE_DOCUMENT_UP_TO,
  type PreviewTheme,
  type PrintoutInfo,
  type RevealView,
  type SubtreeExtent,
} from "./wasmPreview";
import type { PreviewLineMap } from "./previewSync";
import type { PreviewScope } from "../store/editorStore";
import { inlinePreviewRenderer, type PreviewRenderer } from "./previewRenderer";
import type { PtxSourceMap, SourceMapEntry } from "@pretextbook/pretext-html";
import { rewriteGeneratedImages, type GeneratedImageResolver } from "../generators/previewImages";
import type { ProjectFile } from "../types/editor";
import { downloadProjectFile } from "./downloadFile";
import { linkProjectFiles, projectFileForClick } from "./previewFileLinks";
import { guardPreviewPage } from "./previewGuard";
import {
  deliverIframePages,
  markIframePages,
  prepareIframePages,
  type DeliveredIframePages,
  type IframePages,
} from "./iframePages";

/** No interactives: one object, so a render without any never looks like a change. */
const NO_IFRAME_PAGES: IframePages = {};

interface LivePreviewProps {
  /**
   * Where a generated asset's picture is, for the `generated/<element>/<label>.svg`
   * the rendered page refers to (see `generators/previewImages.ts`). Applied to
   * the page as delivered, never to the render, so a newly stored picture
   * reaches the page without re-rendering. Memoize it.
   */
  generatedImageUrl?: GeneratedImageResolver;
  /**
   * The files the project's interactives load. An interactive's page is given
   * the text of the ones it names, so an edit shows without a save (see
   * `inlineProjectFiles`).
   */
  projectFiles?: readonly ProjectFile[];
  /**
   * What the local renderer is given: a complete `<pretext>` document, or —
   * with {@link LivePreviewProps.fragment} — one division on its own.
   */
  content: string;
  /**
   * What the *server* build is given instead, when one is used: always a
   * complete standalone document, since a build server has no notion of
   * rendering a fragment inside a context it was never sent. Defaults to
   * `content`, which is correct whenever that is already a whole document.
   */
  serverContent?: string;
  title?: string;
  /**
   * Which conversion this document needs — `"slides"` for a `<slideshow>`
   * root, `"html"` otherwise. Only consulted on the server path: a local
   * render reports its own target back from the renderer, which is more
   * reliable than anything a caller can assert.
   *
   * This is pretext-html's vocabulary. A build server that spells the deck
   * conversion differently (the PreTeXt CLI calls it `revealjs`) is the host's
   * business to translate in `onRebuild`.
   */
  documentTarget?: "html" | "slides";
  /**
   * Server-side rebuild handler. Optional: when the browser can render
   * locally (WebAssembly JSPI), the preview builds in-page and this is never
   * called. It remains the fallback for engines without JSPI, so hosts that
   * must support them should keep providing it.
   *
   * `target` is {@link LivePreviewProps.documentTarget}. Without it a build
   * server has to guess the conversion by scanning the source, which is how a
   * deck ends up built as a website.
   */
  onRebuild?: (
    content: string,
    title: string,
    postToIframe: (url: string, data: any) => void,
    target: "html" | "slides",
  ) => void;
  /**
   * Called when the author clicks somewhere in the preview, for preview →
   * source sync.
   *
   * `line` refers to the rendered (assembled) document, which is not the
   * editor buffer, and `elementId` is the clicked element's rendered id —
   * which encodes the division that authored it. The caller needs both to
   * translate the click (see previewSync.ts).
   *
   * Only fires on the local render: a server-built preview is cross-origin and
   * cannot be inspected.
   */
  onSyncToSource?: (click: {
    assembledLine: number;
    elementId: string;
  }) => void;
  /**
   * Identity of the division being previewed. Changing it rebuilds, because
   * the preview must show the division the editor is showing: sync maps
   * between the buffer and the rendered page, and those have to be the same
   * document or every lookup is nonsense.
   *
   * This is deliberately an identity rather than the content — content changes
   * on every keystroke and must *not* rebuild.
   *
   * It doubles as the `@xml:id` matched against {@link contextSource}, which
   * is how the renderer knows which division of the surrounding document
   * `content` stands in for.
   */
  divisionId?: string;
  /**
   * Translates lines between the editor buffer and the assembled document
   * that is actually rendered. Used to report a well-formedness error's line
   * number in terms of what the author sees in Monaco, rather than the
   * assembled document's own line count.
   */
  previewLineMap?: PreviewLineMap | null;
  /**
   * Whether `content` is a bare division (a lone `<section>`, `<chapter>`, …)
   * that the renderer should wrap, rather than a complete `<pretext>`
   * document. Required for {@link contextSource} to apply.
   */
  fragment?: boolean;
  /**
   * The complete project document to render `content` *inside of*, so the
   * division is numbered as the built book numbers it and its outgoing
   * `<xref>`s resolve. Omit to render the division standalone — which
   * restarts numbering at 1 and leaves those references as PreTeXt's
   * "missing target" placeholder.
   */
  contextSource?: string;
  /** `<docinfo>` for a standalone fragment: LaTeX macros, custom settings. */
  docinfo?: string;
  /**
   * The project's publication file, as XML, so the preview numbers, knowls and
   * shows what a build would. Omit for PreTeXt's defaults.
   */
  publication?: string;
  /**
   * Drive the preview's light/dark mode from the host's own theme.
   *
   * Omit — the default — and the page keeps its native behaviour, deciding
   * from `localStorage` and `prefers-color-scheme`. That is deliberately the
   * default: setting this re-applies the host's theme on *every* rebuild, so
   * a choice the author makes in the preview's own readability menu would be
   * undone a second later. Only pass it if the host has a theme worth
   * mirroring.
   */
  theme?: PreviewTheme;
  /**
   * Text for the dismissible banner across the top of the preview, warning
   * that it is not a real build. Pass an empty string for no banner.
   */
  bannerMessage?: string;
  /**
   * How much of `content` to render: the division around {@link cursorLine}
   * (`"cursor"`), or all of it (`"editor"`, the default). Only the local
   * renderer can narrow a render; the server path always builds `serverContent`
   * whole. A slideshow (`documentTarget` "slides") is always rendered whole
   * too — a deck's sections are not pages in their own right.
   */
  scope?: PreviewScope;
  /**
   * The author's cursor, as a 1-based line of `content` — the rendered text,
   * not the editor buffer; the caller translates (see previewSync.ts). Which
   * division a `"cursor"`-scoped render shows, and what makes it follow the
   * author: a cursor leaving the rendered division re-renders. Changing it
   * never rebuilds in any other scope.
   */
  cursorLine?: number;
  /**
   * Offer the scope choice in the preview's own toolbar. Omit to hide the
   * control, for a preview with no cursor to follow (a snippet's).
   */
  onScopeChange?: (scope: PreviewScope) => void;
  /**
   * What performs a local render: in a worker, when the host serves one (see
   * previewRenderer.ts), else on this thread. Defaults to this thread.
   */
  renderer?: PreviewRenderer;
}

export interface LivePreviewHandle {
  rebuild: () => void;
  /**
   * Scroll the preview to whatever was rendered from `assembledLine`, for
   * source → preview sync. A no-op when nothing maps to that line.
   */
  scrollToAssembledLine: (assembledLine: number) => void;
}

/**
 * The rendered element a source-map entry points at.
 *
 * Not every mapped element survives into the page with an id — the stylesheets
 * emit ids selectively — so walk the entry's ancestor chain outward until one
 * does. Scrolling to the enclosing division is a good answer; scrolling nowhere
 * is not.
 */
function elementForEntry(
  doc: Document,
  sourceMap: PtxSourceMap,
  entry: SourceMapEntry,
): Element | null {
  let current: SourceMapEntry | undefined = entry;
  while (current) {
    const element = doc.getElementById(current.id);
    if (element) return element;
    current = current.parent
      ? findEntryById(sourceMap, current.parent)
      : undefined;
  }
  return null;
}

/**
 * The source line a click in the preview corresponds to, or `undefined` when
 * the click landed on markup that came from no particular source element
 * (MathJax output, chrome the stylesheets add).
 *
 * Walks up from the clicked node rather than requiring a direct hit, since the
 * text under the pointer is usually a child of the element that carries the id.
 */
function entryForClick(
  target: EventTarget | null,
  sourceMap: PtxSourceMap,
): SourceMapEntry | undefined {
  // `target` belongs to the iframe's realm, so `instanceof Element` — which
  // tests *this* window's constructor — is always false for it, even though
  // the document is same-origin. Duck-type on nodeType instead. A click can
  // also land on a text node, so start from its parent element.
  const node = target as Node | null;
  let element: Element | null =
    node == null
      ? null
      : node.nodeType === 1
      ? (node as Element)
      : node.parentElement;

  while (element) {
    if (element.id) {
      const entry = findEntryById(sourceMap, element.id);
      if (entry) return entry;
    }
    element = element.parentElement;
  }
  return undefined;
}

/**
 * The division a click on a link to another page asks for, or `undefined` for
 * a click anywhere else.
 *
 * On a one-page preview every link to a division that is not on the page —
 * the rows of a summary page, the page's own table of contents, Prev/Up/Next
 * — goes nowhere, and the renderer marks each with `data-ptx-division`: the
 * division's `xml:id`, which is also its id in the source map. The line is
 * the division's when the map knows it, and the top otherwise: the map is
 * trimmed to the open division, so a link out of it (to a sibling, or the
 * root) still names where to go, just not where in it. Same realm caveat as
 * {@link entryForClick}: walk by hand rather than trusting `instanceof`.
 */
function linkedDivisionForClick(
  target: EventTarget | null,
  sourceMap: PtxSourceMap,
): { id: string; line: number } | undefined {
  const node = target as Node | null;
  let element: Element | null =
    node == null
      ? null
      : node.nodeType === 1
      ? (node as Element)
      : node.parentElement;
  while (element) {
    const id = element.getAttribute("data-ptx-division");
    if (id) return { id, line: findEntryById(sourceMap, id)?.line ?? 1 };
    element = element.parentElement;
  }
  return undefined;
}

/**
 * The page in the iframe, as much as patching the next render into it needs.
 */
interface ShownPage {
  /**
   * The HTML it shows, as rendered — pristine, before any of its scripts ran.
   * After a patch this is the render patched *in*, not the `srcdoc` the page
   * originally loaded from.
   */
  html: string;
  /** `html` parsed, filled in the first time a patch needs it. */
  doc: Document | null;
  /**
   * What the page is, for deciding whether the next render may be patched into
   * it: only a re-render of the same division is, since anything else is a
   * different page. Null for a page that must always load from scratch — a
   * slideshow, which reveal.js lays out once at initialize, and print preview,
   * which pretext-core.js builds destructively on load.
   */
  patchKey: string | null;
  /**
   * Whether the iframe has finished loading it. A page still loading is not
   * yet the document `html` describes, so there is nothing to patch.
   */
  loaded: boolean;
}

/**
 * The key pretext-core.js reads to decide light/dark. Because the preview
 * shares this origin — and so this exact `localStorage` — with the editor, an
 * author's choice in the preview's own readability menu survives every rebuild
 * without any help from us.
 */
const PRETEXT_THEME_KEY = "theme";

/**
 * Start the preview in light mode, matching the editor, which ships no dark
 * mode of its own.
 *
 * Seeds the key only when it is unset. With no value pretext-core.js falls
 * back to `prefers-color-scheme`, so an author on a dark-mode OS would get a
 * dark preview beside light editor chrome. Writing the same key the readability
 * menu writes — rather than overriding the page after the fact — means a
 * deliberate choice there still wins, and still persists across rebuilds.
 *
 * Skipped entirely when the host drives the theme itself (the `theme` prop),
 * since the injected bridge then owns the decision.
 */
function defaultPreviewToLight(): void {
  try {
    if (localStorage.getItem(PRETEXT_THEME_KEY) === null) {
      localStorage.setItem(PRETEXT_THEME_KEY, "light");
    }
  } catch {
    // Storage unavailable (private mode, blocked cookies). The preview falls
    // back to prefers-color-scheme, exactly as it did before.
  }
}

/**
 * Where the author's last choice of layout for a printout — on paper, or the
 * web view — is remembered. An author who opens worksheets to lay them out
 * wants paper every time; one who is writing the questions wants the page
 * that updates as they type, and should not have to leave print preview on
 * every worksheet they open.
 */
const PRINT_LAYOUT_KEY = "pretext-plus:preview-print-layout";

/** Whether to open a printout division on paper: the remembered choice, else not. */
function prefersPrintLayout(): boolean {
  try {
    return localStorage.getItem(PRINT_LAYOUT_KEY) === "print";
  } catch {
    return false;
  }
}

function rememberPrintLayout(onPaper: boolean): void {
  try {
    localStorage.setItem(PRINT_LAYOUT_KEY, onPaper ? "print" : "web");
  } catch {
    // Storage blocked — the choice just doesn't outlive this session.
  }
}

/** Zoom steps for a slideshow, coarse enough that a click is visible. */
const REVEAL_ZOOM_STEP = 0.25;
const REVEAL_ZOOM_MIN = 0.25;
const REVEAL_ZOOM_MAX = 1;

// Secondary controls: view toggles and zoom.
// `aria-pressed:` highlights the active half of a segmented control.
const PREVIEW_BUTTON_CLASSES =
  "rounded-sm py-[0.3125rem] px-2 text-xs font-semibold text-gray-700 bg-white border border-gray-300 cursor-pointer leading-none transition-colors duration-200 ease-in-out enabled:hover:bg-gray-100 disabled:opacity-[0.45] disabled:cursor-default aria-pressed:text-emerald-800 aria-pressed:bg-emerald-100 aria-pressed:border-emerald-300";
// Segmented pairs read as one control: shared border, square inner corners.
// Applied only to buttons rendered inside a two-button .preview-zoom /
// .preview-segmented group (never a lone button like "Exit print preview"),
// where `first:`/`last:` resolve against exactly that pair of siblings.
const PREVIEW_BUTTON_SEGMENTED_CLASSES =
  "first:rounded-r-none last:rounded-l-none last:-ml-px";

const LivePreview = forwardRef<LivePreviewHandle, LivePreviewProps>(
  (
    {
      content,
      serverContent,
      title,
      documentTarget = "html",
      onRebuild,
      onSyncToSource,
      divisionId,
      previewLineMap,
      fragment,
      contextSource,
      docinfo,
      publication,
      theme,
      bannerMessage,
      scope = "editor",
      cursorLine,
      onScopeChange,
      renderer = inlinePreviewRenderer,
      generatedImageUrl,
      projectFiles,
    },
    ref,
  ) => {
    const [isRebuilding, setIsRebuilding] = useState(false);
    // The last render that succeeded. Kept across failures so a transient
    // typo does not blank the panel and lose the author's place.
    const [previewHtml, setPreviewHtml] = useState<string | null>(null);
    // The pages of that render's interactives (see iframePages.ts). Held apart
    // from the HTML: editing an interactive's script changes only its page.
    const [previewPages, setPreviewPages] = useState<IframePages>(NO_IFRAME_PAGES);
    // What each iframe on the page was last given, so only a changed page
    // reloads; and the pages as of the latest delivery, for a document that
    // finishes loading later.
    const deliveredPages = useRef<DeliveredIframePages>(new WeakMap());
    const iframePagesRef = useRef<IframePages>(NO_IFRAME_PAGES);
    // Which conversion produced it: "slides" unlocks the deck controls.
    const [renderTarget, setRenderTarget] = useState<"html" | "slides">("html");
    const [error, setError] = useState<string | null>(null);
    // Slideshow presentation, applied without re-rendering (see pageHtml).
    const [revealView, setRevealView] = useState<RevealView>("scroll");
    const [revealZoom, setRevealZoom] = useState(REVEAL_ZOOM_MAX);
    // The page's printouts, and which of them (if any) is being shown laid out
    // for paper. Both are applied to the rendered page rather than baked into
    // it, so switching costs a re-delivery and not a re-render.
    const [printouts, setPrintouts] = useState<PrintoutInfo[]>([]);
    const [printoutId, setPrintoutId] = useState<string | null>(null);
    // Which division the latest render belongs to. Two things key off it: the
    // print selection above — re-rendering the same division on every
    // keystroke must not drag the author out of print preview, or back into
    // it, so the default is applied once per division rather than once per
    // render — and whether the render may be patched into the page on screen.
    // The initial `null` is a sentinel no `divisionId` can equal, including
    // `undefined` in document mode.
    const renderedDivision = useRef<string | undefined | null>(null);
    const iframeRef = useRef<HTMLIFrameElement>(null);
    // What the iframe is showing; null until the first local delivery.
    const shownPage = useRef<ShownPage | null>(null);
    const savedScrollPosition = useRef<{ x: number; y: number } | null>(null);
    // Only the newest render may commit: a fast second rebuild must not be
    // overwritten by a slower one that started earlier.
    const renderToken = useRef(0);
    // Source map for whatever is currently displayed. A ref, not state: it is
    // only ever read inside callbacks, and re-rendering on it would be waste.
    const sourceMapRef = useRef<PtxSourceMap>([]);
    // The cursor as of now, for a render to read when it starts — the content
    // debounce fires a `preview` closed over an older cursor, and a render
    // must follow the author, not the keystroke.
    const cursorLineRef = useRef(cursorLine);
    useEffect(() => {
      cursorLineRef.current = cursorLine;
    }, [cursorLine]);
    // Which division the latest render emitted, and where it sits in the
    // source; null when it emitted everything. The extent is what the cursor
    // is compared against, and the id is part of the page's identity: a
    // different division is a different page, loaded fresh rather than
    // patched over the one on screen.
    const renderedSubtree = useRef<SubtreeExtent | null>(null);
    // A line to scroll to once a freshly loaded page is on screen — set when
    // the page changed *because* the cursor moved there, so the author lands
    // on what they went to rather than at the top of it.
    const pendingCursorScroll = useRef<number | null>(null);
    // Kept current so the iframe's click listener — attached once per loaded
    // document — always calls the latest prop.
    const onSyncToSourceRef = useRef(onSyncToSource);
    useEffect(() => {
      onSyncToSourceRef.current = onSyncToSource;
    }, [onSyncToSource]);
    const projectFilesRef = useRef(projectFiles);
    useEffect(() => {
      projectFilesRef.current = projectFiles;
    }, [projectFiles]);

    // Decided once: whether this engine can render in-page at all. A host that
    // provides no server handler gets the local path regardless, since there
    // is nothing to fall back to.
    const renderLocally = isLocalPreviewAvailable() || !onRebuild;
    // Only engines without JSPI ever reach the server path (see renderLocally
    // above), so this is exactly the "your browser is using the slower remote
    // build" case worth mentioning.

    const showBrowserTip = !renderLocally;

    // The text the latest render was asked for, so the content debounce can
    // tell a keystroke from a render some other trigger already started for
    // the same text — the mount, in particular, which used to cost a second
    // full render a second after the first.
    const lastRequestedContent = useRef<string | null>(null);

    const preview = useCallback(() => {
      const source = content;
      const previewTitle = title || "Document title";
      lastRequestedContent.current = source;

      // Save scroll position before rebuilding so the author keeps their place
      // should the new page have to be loaded from scratch; a page patched in
      // place never loses it. Readable for a local render (same-origin); a
      // cross-origin server preview will throw, which is fine.
      try {
        const iframeWindow = iframeRef.current?.contentWindow;
        if (iframeWindow) {
          savedScrollPosition.current = {
            x: iframeWindow.scrollX,
            y: iframeWindow.scrollY,
          };
        }
      } catch {
        savedScrollPosition.current = null;
      }

      setIsRebuilding(true);

      if (renderLocally) {
        const token = ++renderToken.current;
        // Follow the cursor: the innermost division around it, with no
        // chunk level — every division is a page of its own, and one that
        // holds divisions is a summary page. Before the first cursor report
        // the top of the text stands in, which selects the open division
        // itself. The whole-document threshold is only for a complete
        // document: in context mode it would count the whole book and emit
        // all of it (see wasmPreview.ts).
        const followCursor = scope === "cursor" && documentTarget !== "slides";
        const subtree = followCursor
          ? {
              line: cursorLineRef.current ?? 1,
              ...(fragment ? {} : { wholeDocumentUpTo: WHOLE_DOCUMENT_UP_TO }),
            }
          : undefined;
        renderer
          .render(source, {
          divisionId,
          fragment,
          contextSource,
          docinfo,
          publication,
          theme,
          bannerMessage,
          subtree,
          })
          .then(({ html, sourceMap, target, printouts, rootPrintout, subtree, iframePages }) => {
            if (token !== renderToken.current) {
              return;
            }
            sourceMapRef.current = sourceMap;
            const extent = subtreeExtent(sourceMap, subtree) ?? null;
            if (
              renderedDivision.current === divisionId &&
              (extent?.id ?? null) !== (renderedSubtree.current?.id ?? null)
            ) {
              // Same division, different page of it: the cursor went
              // somewhere the page on screen did not show (or the scope
              // changed). The saved scroll position belongs to the old page;
              // land on the cursor instead.
              savedScrollPosition.current = null;
              pendingCursorScroll.current = followCursor
                ? (cursorLineRef.current ?? null)
                : null;
            }
            renderedSubtree.current = extent;
            setRenderTarget(target);
            setPrintouts(printouts);
            if (renderedDivision.current !== divisionId) {
              // A division the author has just switched to. A division that
              // *is* a printout — `worksheet-3.ptx` itself, not a chapter
              // that holds some — opens on paper only if that is how the
              // author last chose to see one (see PRINT_LAYOUT_KEY); the web
              // view, which follows their typing, is the default.
              renderedDivision.current = divisionId;
              setPrintoutId(
                rootPrintout && prefersPrintLayout() ? rootPrintout : null,
              );
            } else {
              // Same division, edited: the printout being shown may have just
              // been renamed or deleted out from under the selection.
              setPrintoutId((current) =>
                current && printouts.some((printout) => printout.id === current)
                  ? current
                  : null,
              );
            }
            setPreviewHtml(html);
            setPreviewPages(
              iframePages && Object.keys(iframePages).length > 0
                ? iframePages
                : NO_IFRAME_PAGES,
            );
            setError(null);
          })
          .catch((err) => {
            if (token !== renderToken.current) {
              return;
            }
            // Keep whatever is already on screen; only report the failure.
            const assembledLine = findWellformednessErrorLine(source);
            const editorLine =
              assembledLine !== undefined
                ? previewLineMap?.toEditor(assembledLine)
                : undefined;
            setError(describePreviewError(err, editorLine));
          })
          .finally(() => {
            if (token === renderToken.current) {
              setIsRebuilding(false);
            }
          });
        return;
      }

      // Server path: the host posts the source into our named iframe. It gets
      // the complete document, never the bare fragment the local renderer can
      // place in context — a build server would have nothing to place it in.
      const postHelper = (url: string, data: any) => {
        postToIframe(url, data, "livePreview");
      };
      onRebuild?.(serverContent ?? source, previewTitle, postHelper, documentTarget);
    }, [
      content,
      serverContent,
      title,
      documentTarget,
      onRebuild,
      renderLocally,
      previewLineMap,
      divisionId,
      fragment,
      contextSource,
      docinfo,
      publication,
      theme,
      bannerMessage,
      scope,
      renderer,
      // Note: not revealView/revealZoom. A deck's presentation is applied to
      // the rendered page (see pageHtml), never baked into the render, so
      // changing it must not invalidate this callback. Nor cursorLine: it is
      // read through a ref, and a render is only ever *started* for it by the
      // effect below, when it has left the rendered division.
    ]);

    // The page as it should currently appear. Switching a deck's view or zoom,
    // or entering and leaving print preview, only rewrites a small bridge in
    // HTML we already hold, so each costs a re-delivery rather than a
    // re-render — which for a slideshow is the difference between instant and
    // a second of waiting.
    const pageHtml = useMemo(() => {
      if (previewHtml === null) return null;
      const images = generatedImageUrl ? rewriteGeneratedImages(previewHtml, generatedImageUrl) : previewHtml;
      // An interactive's iframe names a page that exists nowhere: take the
      // `src` off and sandbox it here, before anything can request it. The
      // page itself is set on the live iframe (see the delivery effect). Every
      // other iframe is sandboxed here too, so none can navigate the editor.
      const rendered = markIframePages(images, previewPages, {
        baseUrl: typeof document === "undefined" ? undefined : document.baseURI,
      });
      const linked = linkProjectFiles(rendered, projectFiles);
      const page =
        renderTarget === "slides"
          ? applyRevealView(linked, revealView, revealZoom)
          : linked;
      // Unconditionally, "off" included: the print bridge keeps its answer on
      // a window property, so a page delivered without one would inherit
      // whatever the previous delivery said.
      const printed = applyPrintPreview(page, printoutId ?? undefined);
      // Last, and on every page: this document shares the editor's origin, so
      // nothing in the source may get to run script in it (see previewGuard.ts).
      return guardPreviewPage(printed);
    }, [previewHtml, previewPages, renderTarget, revealView, revealZoom, printoutId, generatedImageUrl, projectFiles]);

    // The interactives' pages as their iframes get them: `external/…` resolved
    // against the editor's page, as the main page's are, and generated images
    // pointed at their stored pictures.
    const iframePages = useMemo(
      () =>
        prepareIframePages(previewPages, {
          baseUrl: typeof document === "undefined" ? undefined : document.baseURI,
          generatedImageUrl,
          files: projectFiles,
        }),
      [previewPages, generatedImageUrl, projectFiles],
    );

    /** Give the page on screen its interactives; a no-op for those unchanged. */
    const deliverPages = useCallback(() => {
      try {
        const doc = iframeRef.current?.contentDocument;
        if (doc) deliverIframePages(doc, iframePagesRef.current, deliveredPages.current);
      } catch {
        // A server-built preview is cross-origin, and has real pages anyway.
      }
    }, []);

    // Put the page on screen. A re-render of the page already there is patched
    // into it (see patchPreviewPage): only the blocks that changed are replaced
    // and re-typeset, so the preview updates without blanking, and the author
    // keeps their scroll position and whatever they had opened. Anything else
    // — a first page, another division, a slideshow, print preview, or a
    // change the patcher declines — is delivered as a fresh document.
    //
    // `srcdoc` is set here rather than passed as a prop: a patched page must
    // keep the `srcdoc` it loaded from, and the next fresh delivery must reload
    // even when its HTML happens to equal that stale attribute (an edit undone
    // after a patch), which React would skip as unchanged.
    useEffect(() => {
      const iframe = iframeRef.current;
      if (!renderLocally || pageHtml === null || !iframe) return;
      const shown = shownPage.current;
      iframePagesRef.current = iframePages;
      if (shown?.html === pageHtml) {
        // Same page, but an interactive's own page may have changed — an edit
        // to its script appears nowhere in the HTML that frames it.
        if (shown.loaded) deliverPages();
        return;
      }
      const patchKey =
        renderTarget === "html" && printoutId === null
          ? `division:${renderedDivision.current ?? ""}` +
            `/subtree:${renderedSubtree.current?.id ?? ""}`
          : null;
      const win = iframe.contentWindow;
      if (patchKey !== null && shown?.loaded && shown.patchKey === patchKey && win) {
        const next = parsePreviewPage(pageHtml);
        shown.doc ??= parsePreviewPage(shown.html);
        if (patchPreviewPage(win, shown.doc, next)) {
          shownPage.current = { html: pageHtml, doc: next, patchKey, loaded: true };
          // No load follows to consume it, and the page never lost its place.
          savedScrollPosition.current = null;
          // The interactives the patch inserted, or whose pages changed.
          deliverPages();
          return;
        }
      }
      shownPage.current = { html: pageHtml, doc: null, patchKey, loaded: false };
      iframe.srcdoc = pageHtml;
    }, [pageHtml, iframePages, deliverPages, renderTarget, printoutId, renderLocally]);

    /** Scroll the page to whatever was rendered from `assembledLine`, if anything. */
    const scrollToAssembledLine = useCallback(async (assembledLine: number) => {
      const sourceMap = sourceMapRef.current;
      const entry = findEntryForLine(sourceMap, assembledLine);
      const doc = iframeRef.current?.contentDocument;
      if (!entry || !doc) return;
      const element = elementForEntry(doc, sourceMap, entry);
      element?.scrollIntoView({ block: "center", behavior: "smooth" });
    }, []);

    /**
     * Wire up a document that has just appeared in the iframe: preview → source
     * sync, and the scroll position saved before the rebuild.
     *
     * Called once per loaded document, so the listener is attached fresh each
     * time and there is nothing to clean up. A patch keeps the document, and
     * with it the listener, which reads the source map through a ref and so
     * follows each render. Passive and non-capturing: the page's own links and
     * knowls behave normally.
     */
    const wireRenderedDocument = useCallback(() => {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) return;
      deliverPages();
      doc.addEventListener("click", (event) => {
        // A link to a data file downloads it, as it does in the built page. The
        // copy comes from the project here, so it has the author's latest edits.
        const path = projectFileForClick(event.target);
        const file = path && projectFilesRef.current?.find((f) => f.path === path);
        if (file) {
          event.preventDefault();
          downloadProjectFile(file);
          return;
        }
        // A link to a division not on this page goes nowhere here (see
        // linkedDivisionForClick). Treat a click on one as "take me there":
        // syncing the editor to the division opens it, or moves the cursor
        // into it, and a cursor-scoped preview then follows. Checked before
        // the ordinary walk, which would find the link's enclosing element —
        // a summary list, the page's table of contents — instead.
        const linked = linkedDivisionForClick(event.target, sourceMapRef.current);
        if (linked) {
          event.preventDefault();
          onSyncToSourceRef.current?.({
            assembledLine: linked.line,
            elementId: linked.id,
          });
          return;
        }
        const entry = entryForClick(event.target, sourceMapRef.current);
        if (entry) {
          onSyncToSourceRef.current?.({
            assembledLine: entry.line,
            elementId: entry.id,
          });
        }
      });
      if (pendingCursorScroll.current !== null) {
        const line = pendingCursorScroll.current;
        pendingCursorScroll.current = null;
        savedScrollPosition.current = null;
        void scrollToAssembledLine(line);
        return;
      }
      if (savedScrollPosition.current) {
        try {
          iframeRef.current?.contentWindow?.scrollTo(
            savedScrollPosition.current.x,
            savedScrollPosition.current.y,
          );
        } catch {
          // Cross-origin iframe; scroll position cannot be restored.
        }
        savedScrollPosition.current = null;
      }
    }, [scrollToAssembledLine, deliverPages]);

    // Follow the host's theme without re-rendering. Only meaningful when the
    // host drives the theme at all — otherwise no bridge was injected and the
    // message goes nowhere.
    useEffect(() => {
      if (!theme) return;
      iframeRef.current?.contentWindow?.postMessage(
        previewThemeMessage(theme),
        window.location.origin,
      );
    }, [theme, pageHtml]);

    // Rebuild when the preview opens, and whenever the author switches to a
    // different division — otherwise the page on screen belongs to the
    // division they just left, and both sync directions would be translating
    // between two unrelated documents.
    //
    // Not on every content change: rebuilds are otherwise driven by save
    // (Ctrl+S), Ctrl+Enter, the Rebuild button, and — when rendering
    // locally — the debounced effect below, so a half-typed document is
    // never rendered through the (comparatively expensive) server path.
    useEffect(() => {
      // Before the first render, so the very first page already knows its
      // theme. Not needed when the host drives it: the injected bridge does.
      if (!theme) defaultPreviewToLight();
      preview();
      // Also on a scope change: the page on screen is the wrong amount of the
      // division either way.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [divisionId, scope]);

    // Follow the cursor out of the rendered division. Only when it has
    // actually left — moving about inside the page on screen costs nothing —
    // and on a short debounce, so holding an arrow key through a chapter's
    // table of contents does not render a page per section it passes.
    useEffect(() => {
      if (!renderLocally || scope !== "cursor" || cursorLine === undefined) {
        return;
      }
      if (!cursorOutsideSubtree(renderedSubtree.current ?? undefined, cursorLine)) {
        return;
      }
      const timer = setTimeout(() => {
        preview();
      }, 300);
      return () => clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cursorLine, scope, renderLocally]);

    // Local renders are cheap enough (~90ms warm) to keep the preview live
    // while typing. Debounced 1s past the last keystroke rather than firing
    // on every change, so a fast typist doesn't queue up a render per
    // character. Server builds stay manual-only (see effect above) — a
    // network round trip on every pause would be both slow and wasteful.
    useEffect(() => {
      if (!renderLocally || lastRequestedContent.current === content) return;
      const timer = setTimeout(() => {
        preview();
      }, 1000);
      return () => clearTimeout(timer);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [content, renderLocally]);

    useImperativeHandle(
      ref,
      () => ({
        rebuild: preview,
        scrollToAssembledLine: (assembledLine: number) => {
          void scrollToAssembledLine(assembledLine);
        },
      }),
      [preview, scrollToAssembledLine],
    );

    const handleIframeLoad = () => {
      // A local render settles its own rebuilding state once the promise
      // resolves; the server path has nothing else to tell it that the build
      // finished.
      if (!renderLocally) {
        setIsRebuilding(false);
      } else {
        // Null for the iframe's initial about:blank, which is not a page.
        if (shownPage.current) shownPage.current.loaded = true;
        wireRenderedDocument();
      }
    };

    const isSlideshow = renderTarget === "slides";
    const zoomPercent = Math.round(revealZoom * 100);
    const stepZoom = (delta: number) =>
      setRevealZoom((current) =>
        Math.min(
          REVEAL_ZOOM_MAX,
          Math.max(
            REVEAL_ZOOM_MIN,
            // Rounded because repeated float steps drift off the step grid.
            Math.round((current + delta) * 100) / 100,
          ),
        ),
      );

    return (
      <div className="flex flex-col w-full h-full">
        <div className="relative flex items-center justify-left p-2 bg-[#f3f3f3] border-b border-[#dde0e6]">
          <p className="text-base font-medium m-0">
            {printoutId ? "Print preview" : "Live preview"}
          </p>
          <div className="absolute right-2 flex items-center gap-1.5">
            {/*
              How much to render. Offered only where there is a cursor to
              follow, and never for a deck, which is always rendered whole.
            */}
            {onScopeChange && renderLocally && documentTarget !== "slides" && (
              <span
                className="inline-flex items-center"
                role="group"
                aria-label="Preview scope"
              >
                <button
                  className={clsx(
                    PREVIEW_BUTTON_CLASSES,
                    PREVIEW_BUTTON_SEGMENTED_CLASSES,
                  )}
                  aria-pressed={scope === "cursor"}
                  onClick={() => onScopeChange("cursor")}
                  title="Show just the division you're working in (faster on long documents)"
                >
                  At cursor
                </button>
                <button
                  className={clsx(
                    PREVIEW_BUTTON_CLASSES,
                    PREVIEW_BUTTON_SEGMENTED_CLASSES,
                  )}
                  aria-pressed={scope === "editor"}
                  onClick={() => onScopeChange("editor")}
                  title="Show the whole open division, including everything inside it"
                >
                  Everything
                </button>
              </span>
            )}
            {/*
              PreTeXt's own printer icon on each printout is deliberately inert
              in a preview render — the URL it would reload does not exist — so
              the paper layout is offered from here instead. Absent for a page
              with no printouts, where there is nothing to lay out.
            */}
            {!isSlideshow && printouts.length > 0 && (
              <select
                className={clsx(
                  "rounded-sm py-1 px-1.5 max-w-56 text-xs font-semibold border cursor-pointer leading-tight",
                  printoutId
                    ? "text-emerald-800 bg-emerald-100 border-emerald-300"
                    : "text-gray-700 bg-white border-gray-300 hover:bg-gray-100",
                )}
                // Mirrored onto the element to match the `aria-pressed:`
                // data-driven pattern the other preview controls below use.
                data-layout={printoutId ?? ""}
                aria-label="Preview layout"
                title="See how this worksheet or handout will look on paper"
                value={printoutId ?? ""}
                onChange={(event) => {
                  const chosen = event.target.value || null;
                  setPrintoutId(chosen);
                  rememberPrintLayout(chosen !== null);
                }}
              >
                <option value="">Web view</option>
                <optgroup label="Print preview">
                  {printouts.map((printout) => (
                    <option key={printout.id} value={printout.id}>
                      {printout.label || printout.id}
                    </option>
                  ))}
                </optgroup>
              </select>
            )}
            {isSlideshow && (
              <>
                <span
                  className="inline-flex items-center"
                  role="group"
                  aria-label="Slide zoom"
                >
                  <button
                    className={clsx(
                      PREVIEW_BUTTON_CLASSES,
                      PREVIEW_BUTTON_SEGMENTED_CLASSES,
                    )}
                    onClick={() => stepZoom(-REVEAL_ZOOM_STEP)}
                    disabled={revealZoom <= REVEAL_ZOOM_MIN}
                    title="Zoom out: smaller text, so more of each slide is visible"
                    aria-label="Zoom out"
                  >
                    −
                  </button>
                  <span className="min-w-12 px-1 text-center text-[0.6875rem] font-semibold [font-variant-numeric:tabular-nums] text-gray-600">
                    {zoomPercent}%
                  </span>
                  <button
                    className={clsx(
                      PREVIEW_BUTTON_CLASSES,
                      PREVIEW_BUTTON_SEGMENTED_CLASSES,
                    )}
                    onClick={() => stepZoom(REVEAL_ZOOM_STEP)}
                    disabled={revealZoom >= REVEAL_ZOOM_MAX}
                    title="Zoom in, up to the deck's true presented size"
                    aria-label="Zoom in"
                  >
                    +
                  </button>
                </span>
                <span
                  className="inline-flex items-center"
                  role="group"
                  aria-label="Slideshow view"
                >
                  <button
                    className={clsx(
                      PREVIEW_BUTTON_CLASSES,
                      PREVIEW_BUTTON_SEGMENTED_CLASSES,
                    )}
                    aria-pressed={revealView === "scroll"}
                    onClick={() => setRevealView("scroll")}
                    title="Show the whole deck as one scrolling page"
                  >
                    Deck
                  </button>
                  <button
                    className={clsx(
                      PREVIEW_BUTTON_CLASSES,
                      PREVIEW_BUTTON_SEGMENTED_CLASSES,
                    )}
                    aria-pressed={revealView === "slides"}
                    onClick={() => setRevealView("slides")}
                    title="Show one slide at a time, with pauses, as it will be presented"
                  >
                    Present
                  </button>
                </span>
              </>
            )}
            <button
              className="rounded-sm py-1.5 px-3 text-xs font-semibold text-white bg-emerald-500 border-none cursor-pointer shadow-[0_1px_2px_0_rgba(0,0,0,0.05)] transition-colors duration-200 ease-in-out hover:bg-emerald-600 active:bg-emerald-700"
              onClick={() => preview()}
            >
              Refresh
            </button>
          </div>
        </div>
        {error && (
          <div
            className="flex items-start gap-2 m-0 mb-2 py-2 px-3 border-l-[3px] border-amber-500 bg-amber-50 text-amber-900 text-[0.8125rem] leading-[1.4]"
            role="status"
            aria-live="polite"
          >
            <span className="flex-1 [overflow-wrap:anywhere]">
              <strong>Preview not updated:</strong> {error}
            </span>
            <button
              className="shrink-0 border-none bg-transparent cursor-pointer text-amber-900 text-base leading-none px-1 hover:text-amber-950"
              onClick={() => setError(null)}
              aria-label="Dismiss preview error"
            >
              ×
            </button>
          </div>
        )}
        <div className="flex-1 flex flex-col overflow-hidden relative">
          {/*
            A warm local render takes ~90ms — a full-screen modal would strobe.
            The blocking overlay is kept for the two cases that genuinely take
            a while: a server build, and the first local render of a session
            (which downloads and instantiates the WASM renderer). After that a
            subtle pill is enough.
          */}
          {isRebuilding &&
            (!renderLocally || previewHtml === null ? (
              <div className="absolute inset-0 bg-black/50 flex items-center justify-center z-[1000]">
                <div className="bg-white rounded-lg py-8 px-12 shadow-[0_10px_25px_rgba(0,0,0,0.3)] flex flex-col items-center gap-4">
                  <div className="w-10 h-10 border-4 border-gray-200 border-t-emerald-500 rounded-full animate-[spin_0.8s_linear_infinite]"></div>
                  <p className="m-0 text-lg font-medium text-gray-800">
                    {renderLocally ? "Preparing preview…" : "Updating preview…"}
                  </p>
                </div>
              </div>
            ) : (
              <div
                className="absolute top-2 right-3 z-[1000] rounded-full py-0.5 px-2.5 text-[0.6875rem] font-semibold text-emerald-800 bg-emerald-100 shadow-[0_1px_2px_0_rgba(0,0,0,0.08)] pointer-events-none"
                role="status"
                aria-live="polite"
              >
                Updating…
              </div>
            ))}
          <iframe
            ref={iframeRef}
            className="flex flex-col w-full h-full border-none"
            name="livePreview"
            title="PreTeXt preview"
            onLoad={handleIframeLoad}
            // Two transports, one element. A local render is patched in or
            // delivered as `srcdoc` by the effect above; the server path posts
            // a form into this iframe *by name*, so it must have no `srcdoc`
            // attribute set at all.
          />
          {showBrowserTip && (
            <div
              className="absolute left-3 right-3 bottom-3 z-[1000] flex items-center gap-2 py-2 px-3 rounded-md bg-gray-800 text-gray-50 text-[0.8125rem] leading-[1.4] shadow-[0_4px_12px_rgba(0,0,0,0.15)]"
              role="status"
              aria-live="polite"
            >
              <span className="flex-1">
                Tip: The preview is faster and shows images better in Chrome or Edge.
              </span>
            </div>
          )}
        </div>
      </div>
    );
  },
);

LivePreview.displayName = "LivePreview";

export default LivePreview;
