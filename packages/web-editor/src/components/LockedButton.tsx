import { useId, useRef, useState, type ReactNode } from "react";
import clsx from "clsx";

export interface LockedButtonProps {
  /** Why the control does nothing, as a sentence. */
  reason: string;
  /** Which edge of the button the reason's bubble lines up with. */
  align?: "left" | "right";
  /** The button's accessible name, when its content doesn't give it one. */
  label?: string;
  className?: string;
  children: ReactNode;
  "data-testid"?: string;
}

/** The bubble's `max-w` below, and the gap it keeps from the window's edge. */
const BUBBLE_WIDTH = 240;
const WINDOW_MARGIN = 8;

/**
 * A button for something the host can't offer here: in its usual place, grayed
 * out, and saying why when it is hovered, focused or tapped. `aria-disabled`
 * rather than `disabled`, since a disabled button takes no focus, and the
 * reason would be out of reach of a keyboard or a touch screen.
 */
const LockedButton = ({ reason, align = "left", label, className, children, ...rest }: LockedButtonProps) => {
  const reasonId = useId();
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);

  // Moved only as far as it takes to stay in the window, which on a phone, or
  // after a long title, the button is too near the edge of.
  const keepInWindow = () => {
    const box = wrapperRef.current?.getBoundingClientRect();
    if (!box) return;
    const left = align === "right" ? box.right - BUBBLE_WIDTH : box.left;
    const furthest = Math.max(WINDOW_MARGIN, window.innerWidth - WINDOW_MARGIN - BUBBLE_WIDTH);
    setShift(Math.min(Math.max(left, WINDOW_MARGIN), furthest) - left);
  };

  return (
    <span
      ref={wrapperRef}
      className="group relative inline-flex"
      onPointerEnter={keepInWindow}
      onFocus={keepInWindow}
    >
      <button
        type="button"
        aria-disabled="true"
        aria-label={label}
        aria-describedby={reasonId}
        className={clsx("cursor-not-allowed", className)}
        {...rest}
      >
        {children}
      </button>
      <span
        id={reasonId}
        role="tooltip"
        className={clsx(
          "absolute top-[calc(100%+6px)] z-30 hidden w-max max-w-[240px] rounded bg-slate-800 px-2.5 py-1.5 text-left text-xs font-normal leading-snug text-white shadow-md group-hover:block group-focus-within:block",
          align === "right" ? "right-0" : "left-0",
        )}
        style={shift ? { transform: `translateX(${shift}px)` } : undefined}
      >
        {reason}
      </span>
    </span>
  );
};

export default LockedButton;
