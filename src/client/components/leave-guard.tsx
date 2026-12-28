import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useBlocker } from "react-router";
import { ConfirmDialog } from "@/components/confirm-button";

/**
 * Asks before the page is left while `changed`. Put `dialog` on the page, and call `release` right before
 * leaving it on purpose, because a draft still counts as changed when it has just been saved.
 */
export function useLeaveGuard(changed: boolean) {
  const { t } = useTranslation();
  const released = useRef(false);
  const blocker = useBlocker(useCallback(() => changed && !released.current, [changed]));

  useEffect(() => {
    if (!changed) return;
    // Reloading or closing the tab: the browser shows its own question.
    const warn = (event: BeforeUnloadEvent) => {
      if (!released.current) event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);

  const release = () => {
    released.current = true;
  };

  const dialog = (
    <ConfirmDialog
      open={blocker.state === "blocked"}
      title={t("leave.title")}
      description={t("leave.description")}
      confirmLabel={t("leave.confirm")}
      cancelLabel={t("leave.keep")}
      onConfirm={() => {
        release();
        blocker.proceed?.();
      }}
      // Runs after either answer; a reset would undo the one that lets go.
      onClose={() => {
        if (!released.current) blocker.reset?.();
      }}
    />
  );

  return { release, dialog };
}
