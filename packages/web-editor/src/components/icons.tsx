/**
 * Every icon the editor draws, in one place. Hosts use the ones exported from
 * the package's index (e.g. for the top bar's primary action and Account
 * menu) so the whole editor shares one icon set.
 */
import type { ReactNode } from "react";
import clsx from "clsx";
import type { SaveStatus } from "./SaveStatusIndicator";

/** The frame every icon shares: a stroked, round-jointed, decorative SVG. */
const SvgIcon = ({
  size,
  strokeWidth,
  viewBox = "0 0 24 24",
  className,
  children,
}: {
  size: number;
  strokeWidth: number;
  viewBox?: string;
  className?: string;
  children: ReactNode;
}) => (
  <svg
    width={size}
    height={size}
    viewBox={viewBox}
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    {children}
  </svg>
);

// ── Explorer rail (36×36) ────────────────────────────────────────────────────

const RailIcon = ({ children }: { children: ReactNode }) => (
  <SvgIcon size={36} strokeWidth={1.2}>
    {children}
  </SvgIcon>
);

/** An outline tree: a top line, and a spine branching to two nested ones. */
export const TocIcon = () => (
  <RailIcon>
    <path d="M8 5H21" />
    <path d="M13 12H21" />
    <path d="M13 19H21" />
    <path d="M4 3.5V10.5C4 11.33 4.67 12 5.5 12H9" />
    <path d="M4 10V17.5C4 18.33 4.67 19 5.5 19H9" />
  </RailIcon>
);

/** A code card stacked on another: source placed in more than one spot. */
export const SnippetsIcon = () => (
  <RailIcon>
    <path d="M7 5.6V3.6C7 3.27 7.27 3 7.6 3H20.4C20.73 3 21 3.27 21 3.6V16.4C21 16.73 20.73 17 20.4 17H18.4" />
    <path d="M3 20.4V7.6C3 7.27 3.27 7 3.6 7H16.4C16.73 7 17 7.27 17 7.6V20.4C17 20.73 16.73 21 16.4 21H3.6C3.27 21 3 20.73 3 20.4Z" />
    <path d="M8 11.5L5.75 14L8 16.5" />
    <path d="M12 11.5L14.25 14L12 16.5" />
  </RailIcon>
);

/** A table: a header row over two columns of data. */
export const DataFileIcon = () => (
  <RailIcon>
    <path d="M4 4.6C4 4.27 4.27 4 4.6 4H19.4C19.73 4 20 4.27 20 4.6V19.4C20 19.73 19.73 20 19.4 20H4.6C4.27 20 4 19.73 4 19.4V4.6Z" />
    <path d="M4 9H20" />
    <path d="M4 14.5H20" />
    <path d="M12 9V20" />
  </RailIcon>
);

/**
 * An exercise being worked: "x =" with a pencil where the answer goes, and
 * the line it has written below. The x is LaTeX's math-italic x (the outline
 * of U+1D465 in New Computer Modern, MathJax's font), filled and thickened by
 * a thin stroke to match the rail's weight.
 */
export const ExercisesIcon = () => (
  <RailIcon>
    <path d="M8.42 7.95C8.42 7.47 7.95 7.23 7.42 7.23C6.97 7.23 6.61 7.47 6.34 7.95C6.12 7.47 5.75 7.23 5.22 7.23C4.7 7.23 4.28 7.47 3.95 7.94C3.66 8.35 3.52 8.66 3.52 8.85C3.52 8.95 3.57 9 3.67 9C3.77 9 3.83 8.95 3.85 8.85C4.05 8.25 4.49 7.53 5.2 7.53C5.54 7.53 5.71 7.75 5.71 8.18C5.71 8.4 5.52 9.22 5.15 10.63C4.98 11.33 4.66 11.68 4.21 11.68C4.06 11.68 3.93 11.65 3.81 11.6C4.08 11.49 4.22 11.3 4.22 11.03C4.22 10.76 4.08 10.62 3.8 10.62C3.45 10.62 3.19 10.91 3.19 11.26C3.19 11.74 3.68 11.98 4.2 11.98C4.64 11.98 5 11.74 5.28 11.26C5.48 11.74 5.86 11.98 6.4 11.98C6.91 11.98 7.33 11.74 7.66 11.27C7.95 10.86 8.09 10.56 8.09 10.36C8.09 10.26 8.04 10.21 7.94 10.21C7.84 10.21 7.79 10.26 7.76 10.36C7.58 10.95 7.11 11.68 6.42 11.68C6.08 11.68 5.9 11.47 5.9 11.04C5.9 10.9 5.95 10.61 6.07 10.14L6.42 8.72C6.62 7.93 6.95 7.53 7.41 7.53C7.56 7.53 7.7 7.56 7.81 7.62C7.53 7.71 7.39 7.9 7.39 8.18C7.39 8.46 7.54 8.59 7.82 8.59C8.16 8.59 8.42 8.29 8.42 7.95Z" fill="currentColor" strokeWidth={0.45} />
    <path d="M10 8.7H13.4" />
    <path d="M10 10.5H13.4" />
    <path d="M3.1 16.6C3.6 15.4 4.2 15.4 4.6 16.6S5.6 17.8 6.1 16.6 7.1 15.4 7.6 16.6 8.6 17.8 9.1 16.6 10.2 15.7 11.4 16.5" />
    <g transform="translate(11.6 16.5) rotate(45)">
      <path d="M0 0L-1.5 -3.5V-11.5c0-.55.45-1 1-1h1c.55 0 1 .45 1 1V-3.5Z" />
      <path d="M-1.5 -3.5H1.5" />
      <path d="M-1.5 -10H1.5" />
    </g>
  </RailIcon>
);

/** Interactives: a graph in a frame, with a slider beneath that drives it. */
export const InteractivesIcon = () => (
  <RailIcon>
    <path d="M3.6 3H20.4C20.7314 3 21 3.26863 21 3.6V14.4C21 14.7314 20.7314 15 20.4 15H3.6C3.26863 15 3 14.7314 3 14.4V3.6C3 3.26863 3.26863 3 3.6 3Z" />
    <path d="M6 9C7.33 5 8.67 5 10 9S12.67 13 14 9S16.67 5 18 9" />
    <path d="M3 20H11" />
    <path d="M15 20H21" />
    <circle cx="13" cy="20" r="2" />
  </RailIcon>
);

/** A picture: a frame holding two peaks and a sun. */
export const AssetsIcon = () => (
  <RailIcon>
    <path d="M3 19.4V4.6C3 4.27 3.27 4 3.6 4H20.4C20.73 4 21 4.27 21 4.6V19.4C21 19.73 20.73 20 20.4 20H3.6C3.27 20 3 19.73 3 19.4Z" />
    <path d="M3 17L8.5 11.5L13 16" />
    <path d="M11.5 14.5L14.5 11.5L21 18" />
    <circle cx="15.5" cy="7.75" r="1.5" />
  </RailIcon>
);

export const FindIcon = () => (
  <RailIcon>
    <circle cx="10" cy="10" r="6" />
    <path d="M14.25 14.25L20 20" />
  </RailIcon>
);

// ── Editor title bar ─────────────────────────────────────────────────────────

/** The division settings toggle in the bar above the code editor. */
export const GearIcon = () => (
  <SvgIcon size={18} strokeWidth={1.5}>
    <path d="M12 15C13.6569 15 15 13.6569 15 12C15 10.3431 13.6569 9 12 9C10.3431 9 9 10.3431 9 12C9 13.6569 10.3431 15 12 15Z" />
    <path d="M19.6224 10.3954L18.5247 7.7448L20 6L18 4L16.2647 5.48295L13.5578 4.36974L12.9353 2H10.981L10.3491 4.40113L7.70441 5.51596L6 4L4 6L5.45337 7.78885L4.3725 10.4463L2 11V13L4.40111 13.6555L5.51575 16.2997L4 18L6 20L7.79116 18.5403L10.397 19.6123L11 22H13L13.6045 19.6132L16.2551 18.5155C16.6969 18.8313 18 20 18 20L20 18L18.5159 16.2494L19.6139 13.598L21.9999 12.9772L22 11L19.6224 10.3954Z" />
  </SvgIcon>
);

/**
 * The settings drawer's open/close caret: points down while the drawer is
 * shut (it opens downward) and up once it is open (it folds back up).
 */
export const CaretIcon = ({ up }: { up: boolean }) => (
  <SvgIcon
    size={14}
    strokeWidth={1.75}
    viewBox="0 0 16 16"
    className={clsx("transition-transform duration-100", up && "rotate-180")}
  >
    <path d="M4 6L8 10L12 6" />
  </SvgIcon>
);

/** The × on an editor tab. */
export const CloseIcon = () => (
  <SvgIcon size={14} strokeWidth={1.5} viewBox="0 0 16 16">
    <path d="M4 4L12 12M12 4L4 12" />
  </SvgIcon>
);

// ── Tree rows ────────────────────────────────────────────────────────────────

/**
 * A tree row's expand/collapse twisty, after VS Code's: points right while the
 * row is shut and turns to point down once it is open.
 */
export const ChevronIcon = ({ open }: { open: boolean }) => (
  <SvgIcon
    size={16}
    strokeWidth={1.5}
    viewBox="0 0 16 16"
    className={clsx("transition-transform duration-100", open && "rotate-90")}
  >
    <path d="M6 3.5L10.5 8L6 12.5" />
  </SvgIcon>
);

// ── Top bar ──────────────────────────────────────────────────────────────────

/** A thin-stroked cloud outline with a mark inside it for each save status. */
export const CloudIcon = ({ status }: { status: SaveStatus }) => (
  <SvgIcon size={20} strokeWidth={1.25}>
    <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    {status === "saved" && <path d="M9 13.75l2 2 4-4" />}
    {(status === "saving" || status === "unsaved") && (
      <>
        <path d="M12 16.5v-5" />
        <path d="M9.75 13.75L12 11.5l2.25 2.25" />
      </>
    )}
    {status === "error" && (
      <>
        <path d="M12 10.75v3" />
        <path d="M12 16.25h.01" />
      </>
    )}
    {status === "offline" && <path d="M4 4l16 16" />}
  </SvgIcon>
);

/** Lucide's "layout-dashboard" (ISC license) — e.g. a host's project-page action. */
export const DashboardIcon = () => (
  <SvgIcon size={16} strokeWidth={2}>
    <rect width="7" height="9" x="3" y="3" rx="1" />
    <rect width="7" height="5" x="14" y="3" rx="1" />
    <rect width="7" height="9" x="14" y="12" rx="1" />
    <rect width="7" height="5" x="3" y="16" rx="1" />
  </SvgIcon>
);

/** Lucide's "user" (ISC license) — e.g. a host's Account menu. */
export const UserIcon = () => (
  <SvgIcon size={16} strokeWidth={2}>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </SvgIcon>
);
