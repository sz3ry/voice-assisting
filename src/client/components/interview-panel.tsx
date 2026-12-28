import { Copy, FileText, Link2, RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage, isOver, useCancelInterview, useRetryAudio } from "@/api";
import { ConfirmButton } from "@/components/confirm-button";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { InterviewStatus, InterviewSummary, Patient } from "../../shared/contract";

const warsawTime = new Intl.DateTimeFormat("pl-PL", {
  timeZone: "Europe/Warsaw",
  year: "numeric",
  month: "2-digit",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

// Assembled from parts: the separators of the locale's own format differ between browsers.
function warsawParts(timestamp: string) {
  const parts = Object.fromEntries(warsawTime.formatToParts(new Date(timestamp)).map((p) => [p.type, p.value]));
  return { date: `${Number(parts.day)}.${parts.month}.${parts.year}`, time: `${parts.hour}:${parts.minute}` };
}

export function useStatusLabel() {
  const { t } = useTranslation();
  return (interview: InterviewSummary) =>
    t(`interview.status.${interview.status}`, { done: interview.audioCount, total: interview.questionCount });
}

const ACTIVE: readonly InterviewStatus[] = ["preparing", "ready", "in_progress"];

/** The active interview of a patient, or else the newest, with what can be done with it, and the other ones. */
export function InterviewPanel({ patient }: { patient: Patient }) {
  const { t } = useTranslation();
  const statusLabel = useStatusLabel();
  const { interviews } = patient;
  const current = interviews.find(({ status }) => ACTIVE.includes(status)) ?? interviews[0];
  const earlier = interviews.filter((interview) => interview !== current);
  const over = !current || isOver(current.status);

  return (
    <div className="flex flex-col gap-3">
      <Badge
        variant={current?.status === "preparation_failed" ? "destructive" : "secondary"}
        className="max-w-full text-sm whitespace-normal"
      >
        {current ? statusLabel(current) : t("interview.status.none")}
      </Badge>
      {current && current.answerCount > 0 && (
        <Button variant="outline" asChild>
          <Link to={answersPath(current)}>
            <FileText aria-hidden="true" />
            {t("interview.answers")}
          </Link>
        </Button>
      )}
      {current && !over && <OpenInterview key={current.id} patient={patient} interview={current} />}
      {over && (
        <Button asChild>
          <Link to={`/patients/${patient.id}/interviews/new`}>
            <Link2 aria-hidden="true" />
            {t("interview.create")}
          </Link>
        </Button>
      )}
      {earlier.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-muted-foreground">
            {t("interview.earlier")}
          </summary>
          <ul className="flex flex-col gap-2 text-sm">
            {earlier.map((interview) => {
              const { date, time } = warsawParts(interview.createdAt);
              return (
                <li key={interview.id} className="wrap-anywhere">
                  {[date, interview.profileName, statusLabel(interview)].join(" · ")}
                  {interview.answerCount > 0 && (
                    <Link
                      to={answersPath(interview)}
                      // The time tells apart two interviews of one day.
                      aria-label={t("interview.answersOf", { date: `${date}, ${time}`, profile: interview.profileName })}
                      className="flex min-h-11 w-fit items-center font-medium text-primary underline underline-offset-4"
                    >
                      {t("interview.answers")}
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}

const answersPath = (interview: InterviewSummary) => `/interviews/${interview.id}/report`;

function OpenInterview({ patient, interview }: { patient: Patient; interview: InterviewSummary }) {
  const { t } = useTranslation();
  const cancel = useCancelInterview();
  const retry = useRetryAudio();
  // `isPending` arrives with the next render, too late to stop a double tap.
  const retrying = useRef(false);
  const failure = cancel.error ?? retry.error;
  const { date, time } = warsawParts(interview.expiresAt);

  return (
    <>
      {interview.link && (
        <>
          <p className="text-sm text-muted-foreground">{t("interview.validUntil", { date: `${date}, ${time}` })}</p>
          <CopyLink link={interview.link} />
        </>
      )}
      {interview.status === "preparation_failed" && (
        <Button
          disabled={retry.isPending}
          onClick={() => {
            if (retrying.current) return;
            retrying.current = true;
            cancel.reset();
            // Not `mutate` with callbacks: they are dropped when a cancel resets the mutation meanwhile.
            const done = () => {
              retrying.current = false;
            };
            retry.mutateAsync(interview.id).then(done, done);
          }}
        >
          <RotateCcw aria-hidden="true" />
          {t("interview.retry")}
        </Button>
      )}
      <ConfirmButton
        title={t("interview.cancelTitle", { name: `${patient.firstName} ${patient.lastName}` })}
        description={t("interview.cancelDescription")}
        confirmLabel={t("interview.cancel")}
        cancelLabel={t("interview.keep")}
        onConfirm={() => {
          retry.reset();
          cancel.mutate(interview.id);
        }}
      >
        <Button variant="ghost" className="text-muted-foreground" disabled={cancel.isPending}>
          {t("interview.cancel")}
        </Button>
      </ConfirmButton>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(failure)}
        </p>
      )}
    </>
  );
}

/** The link is put on the page only when the clipboard cannot take it. */
function CopyLink({ link }: { link: string }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ copied: boolean } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();

  const select = () => {
    field.current?.focus();
    // `select()` alone does nothing in a read-only field on iOS.
    field.current?.setSelectionRange(0, link.length);
  };
  // `result` is a new object after every tap, so each tap selects the field again.
  useEffect(() => {
    if (result && !result.copied) select();
  }, [result]);

  const copy = async () => {
    setResult(null);
    try {
      // Throws also where there is no clipboard, as on a page served over plain HTTP.
      await navigator.clipboard.writeText(link);
      setResult({ copied: true });
    } catch {
      setResult({ copied: false });
    }
  };

  return (
    <>
      <Button onClick={copy}>
        <Copy aria-hidden="true" />
        {t("interview.copy")}
      </Button>
      {result && !result.copied && (
        <div className="flex flex-col gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t("interview.copyByHand")}
          </p>
          <Label htmlFor={id} className="sr-only">
            {t("interview.link")}
          </Label>
          <Input id={id} ref={field} readOnly value={link} onFocus={select} />
        </div>
      )}
      {/* Always present: a live region added together with its text is not announced. */}
      <p role="status" className="text-center text-sm font-medium text-primary empty:sr-only">
        {result?.copied ? t("interview.copied") : ""}
      </p>
    </>
  );
}
