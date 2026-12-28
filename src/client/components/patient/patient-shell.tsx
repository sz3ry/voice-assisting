import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

/** The frame of every patient screen: large text and buttons, and no way into the operator's pages. */
export function PatientShell({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();

  return (
    <main className="mx-auto flex w-full max-w-[480px] flex-col gap-6 pt-[calc(env(safe-area-inset-top)+1.5rem)] pr-[max(1.25rem,env(safe-area-inset-right))] pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pl-[max(1.25rem,env(safe-area-inset-left))] text-lg **:data-[slot=button]:h-14 **:data-[slot=button]:text-lg">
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
