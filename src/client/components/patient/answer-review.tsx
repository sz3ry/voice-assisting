import { useTranslation } from "react-i18next";
import { ApiRequestError, errorMessage } from "@/api";
import { FocusedMessage } from "@/components/patient/patient-shell";
import { Button } from "@/components/ui/button";
import { useSaveAnswer } from "@/patient-api";

/** The text of a recording, for the patient to accept or to record again. */
export function AnswerReview({
  token,
  questionId,
  transcript,
  disabled,
  onRecordAgain,
  onType,
  onRejected,
}: {
  token: string;
  questionId: string;
  transcript: string;
  disabled: boolean;
  onRecordAgain: () => void;
  /** Left out while typing is not offered. */
  onType?: () => void;
  /** The server no longer has this text, so only a new recording can be saved. */
  onRejected: (message: string) => void;
}) {
  const { t } = useTranslation();
  const { save, isPending, error } = useSaveAnswer(token, questionId);
  const blocked = disabled || isPending;

  const accept = () =>
    save({ method: "voice", text: transcript }, (error) => {
      if (error instanceof ApiRequestError && error.code === "transcript_changed") onRejected(errorMessage(error));
    });

  return (
    <>
      <div className="flex flex-col gap-2">
        <FocusedMessage>{t("patient.transcript")}</FocusedMessage>
        <p className="rounded-xl border bg-card p-4 whitespace-pre-wrap wrap-anywhere">{transcript}</p>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {errorMessage(error)}
        </p>
      )}
      <Button disabled={blocked} onClick={accept}>
        {t("patient.next")}
      </Button>
      <Button variant="outline" disabled={blocked} onClick={onRecordAgain}>
        {t("patient.recordAgain")}
      </Button>
      {onType && (
        <Button variant="outline" disabled={blocked} onClick={onType}>
          {t("patient.type")}
        </Button>
      )}
    </>
  );
}
