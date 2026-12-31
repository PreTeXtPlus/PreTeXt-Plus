import FeedbackLink from "./FeedbackLink";
import LockedButton from "./LockedButton";
import { useLockedReason } from "./lockedFeatures";
import { useEditorStore } from "../store/hooks";

interface StoreFeedbackLinkProps {
  label?: string;
  context: string;
  className?: string;
  /** Controlled mode — see `FeedbackLink`'s `open`/`onOpenChange`. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Internal wrapper: reads all FeedbackLink data from the editor store. */
const StoreFeedbackLink = ({
  label,
  context,
  className,
  open,
  onOpenChange,
}: StoreFeedbackLinkProps) => {
  const hasFeedback = useEditorStore((s) => s.hasFeedback);
  const projectUrl = useEditorStore((s) => s.projectUrl);
  const source = useEditorStore((s) => s.source);
  const sourceFormat = useEditorStore((s) => s.sourceFormat);
  const title = useEditorStore((s) => s.title);
  const feedbackSubmit = useEditorStore((s) => s.feedbackSubmit);
  const userEmail = useEditorStore((s) => s.userEmail);

  const lockedReason = useLockedReason("feedback");

  // Controlled, the trigger is the caller's to show locked; only the link that
  // this component draws itself is grayed out here.
  if (lockedReason && open === undefined) {
    return (
      <LockedButton
        reason={lockedReason}
        className="border-none bg-transparent p-0 text-[0.85rem] font-semibold text-slate-400"
      >
        {label ?? "Give feedback"}
      </LockedButton>
    );
  }
  if (!hasFeedback || lockedReason) return null;

  return (
    <FeedbackLink
      label={label}
      context={context}
      className={className}
      projectUrl={projectUrl}
      currentSource={source}
      sourceFormat={sourceFormat}
      title={title}
      onSubmit={feedbackSubmit}
      userEmail={userEmail}
      open={open}
      onOpenChange={onOpenChange}
    />
  );
};

export default StoreFeedbackLink;
