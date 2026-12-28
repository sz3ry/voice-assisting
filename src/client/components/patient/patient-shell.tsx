import { type KeyboardEvent, type MouseEvent, type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const DOUBLE_TAP_MS = 500;

/** The frame of every patient screen: large text and buttons, and no way into the operator's pages. */
export function PatientShell({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  /** The last tap that was let through. After a tap on a button that stays, only that button waits. */
  const lastTap = useRef<{ at: number; only?: Element }>({ at: -Infinity });

  // One button often gives way to another in the same place, which would get the second tap of a double one.
  const dropDoubleTap = (event: MouseEvent) => {
    const button = (event.target as Element).closest("button");
    if (!button) return;
    const now = performance.now();
    const { at, only } = lastTap.current;
    if (now - at < DOUBLE_TAP_MS && (!only || only === button)) {
      event.preventDefault();
      event.stopPropagation();
      // The time runs from the tap that counted, so steady tapping is not ignored for ever.
      return;
    }
    lastTap.current = { at: now, only: "stays" in button.dataset ? button : undefined };
  };

  // A held Enter taps again and again, also the button that comes next.
  const dropKeyRepeat = (event: KeyboardEvent) => {
    if (event.repeat && event.key === "Enter" && (event.target as Element).closest("button")) event.preventDefault();
  };

  return (
    <main
      onClickCapture={dropDoubleTap}
      onKeyDownCapture={dropKeyRepeat}
      className="mx-auto flex w-full max-w-[480px] flex-col gap-6 pt-[calc(env(safe-area-inset-top)+1.5rem)] pr-[max(1.25rem,env(safe-area-inset-right))] pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pl-[max(1.25rem,env(safe-area-inset-left))] text-lg **:data-[slot=button]:h-14 **:data-[slot=button]:text-lg"
    >
      <h1 className="font-semibold text-primary">{t("patient.title")}</h1>
      {children}
    </main>
  );
}

/** A heading that takes the focus when it appears, so that a screen reader announces the new screen. */
export function ScreenHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  return (
    <h2
      ref={heading}
      tabIndex={-1}
      className="scroll-mt-32 text-2xl leading-snug font-semibold whitespace-pre-line wrap-anywhere outline-none"
    >
      {children}
    </h2>
  );
}

/** A message that takes the focus: it stands where a button was, and a screen reader goes on from here. */
export function FocusedMessage({ className, children }: { className?: string; children: ReactNode }) {
  const message = useRef<HTMLParagraphElement>(null);
  useEffect(() => message.current?.focus(), []);

  return (
    <p ref={message} tabIndex={-1} className={cn("outline-none", className)}>
      {children}
    </p>
  );
}

/** There is nothing more to do here: the interview is over, or the link does not lead to one. */
export function ClosingScreen({ reason }: { reason: "completed" | "expired" | "cancelled" | "unknown" }) {
  const { t } = useTranslation();
  return <ScreenHeading key={reason}>{t(`patient.closing.${reason}`)}</ScreenHeading>;
}

export function PatientCrashPage() {
  const { t } = useTranslation();
  return (
    <PatientShell>
      <EmptyState message={t("errors.unknown")}>
        <Button onClick={() => window.location.reload()}>{t("common.retry")}</Button>
      </EmptyState>
    </PatientShell>
  );
}

export function UnknownLinkPage() {
  return (
    <PatientShell>
      <ClosingScreen reason="unknown" />
    </PatientShell>
  );
}
