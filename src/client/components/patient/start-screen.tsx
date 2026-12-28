import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "@/api";
import { Button } from "@/components/ui/button";
import type { QuestionPlayer } from "@/lib/question-player";
import { type MicrophoneAccess, requestMicrophone } from "@/lib/recorder";
import { useStartInterview } from "@/patient-api";

/**
 * The one tap that lets the browser play sound and ask for the microphone. A new interview also needs
 * the consent; one that is `started` already has it.
 */
export function StartScreen({
  token,
  started,
  player,
  onMicrophone,
}: {
  token: string;
  started: boolean;
  player: QuestionPlayer;
  onMicrophone: (access: MicrophoneAccess) => void;
}) {
  const { t } = useTranslation();
  const start = useStartInterview(token);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  // `busy` arrives with the next render, too late to stop a double tap.
  const tapped = useRef(false);

  const begin = async () => {
    if (tapped.current) return;
    tapped.current = true;
    // Both belong to the tap: iOS refuses them after an `await`.
    player.unlock();
    const microphone = requestMicrophone();
    setBusy(true);
    setAsking(true);
    start.reset();

    onMicrophone(await microphone);
    setAsking(false);
    // The error is shown from `start.error`.
    if (!started) await start.mutateAsync().catch(() => {});
    tapped.current = false;
    setBusy(false);
  };

  return (
    <>
      {started ? <p>{t("patient.return")}</p> : <p>{t("patient.intro")}</p>}
      <p className="rounded-xl border bg-card p-4 font-medium">{t("patient.emergency")}</p>
      {!started && (
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            checked={consent}
            disabled={busy}
            onChange={(event) => setConsent(event.target.checked)}
            className="mt-0.5 size-6 shrink-0 accent-primary"
          />
          {t("patient.consent")}
        </label>
      )}
      {start.isError && (
        <p role="alert" className="text-destructive">
          {errorMessage(start.error)}
        </p>
      )}
      {/* Always present: a live region added together with its text is not announced. */}
      <p role="status" className="empty:sr-only">
        {asking ? t("patient.allowMicrophone") : ""}
      </p>
      <Button disabled={busy || !(started || consent)} onClick={begin}>
        {t(started ? "patient.continue" : "patient.start")}
      </Button>
    </>
  );
}
