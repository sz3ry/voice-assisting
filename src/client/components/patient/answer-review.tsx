import { useTranslation } from "react-i18next";
import { errorMessage } from "@/api";
import { FocusedMessage } from "@/components/patient/patient-shell";
import { Button } from "@/components/ui/button";

const ANSWER_CLASS = "rounded-xl border bg-card p-4 whitespace-pre-wrap wrap-anywhere";

/** The text of a recording, for the patient to accept or to record again. */
export function AnswerReview({
  transcript,
  disabled,
  error,
  onAccept,
  onRecordAgain,
  onType,
}: {
  transcript: string;
  disabled: boolean;
  /** Why the text was not saved. */
  error: Error | null;
  onAccept: () => void;
  onRecordAgain: () => void;
  /** Left out while typing is not offered. */
  onType?: () => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <div className="flex flex-col gap-2">
        <FocusedMessage>{t("patient.transcript")}</FocusedMessage>
        <p className={ANSWER_CLASS}>{transcript}</p>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {errorMessage(error)}
        </p>
      )}
      <Button disabled={disabled} onClick={onAccept}>
        {t("patient.next")}
      </Button>
      <Button variant="outline" disabled={disabled} onClick={onRecordAgain}>
        {t("patient.recordAgain")}
      </Button>
      {onType && (
        <Button variant="outline" disabled={disabled} onClick={onType}>
          {t("patient.type")}
        </Button>
      )}
    </>
  );
}

/** An answer that may already be saved. It cannot be changed any more, only sent again. */
export function UnsureAnswer({
  text,
  failures,
  sending,
  onSendAgain,
}: {
  text: string;
  failures: number;
  sending: boolean;
  onSendAgain: () => void;
}) {
  const { t } = useTranslation();

  return (
    <>
      <div className="flex flex-col gap-2">
        <p className="font-medium">{t("patient.answer")}</p>
        <p className={ANSWER_CLASS}>{text}</p>
      </div>
      {/* A new key, so that every failure is announced. */}
      <FocusedMessage key={failures} className="text-destructive">
        {t("patient.answerUnsure")}
      </FocusedMessage>
      <Button disabled={sending} onClick={onSendAgain}>
        {t("patient.sendAgain")}
      </Button>
    </>
  );
}
