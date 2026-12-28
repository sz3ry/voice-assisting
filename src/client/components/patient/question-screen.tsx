import { LoaderCircle, Mic, Square, Volume2 } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "@/api";
import { AnswerReview } from "@/components/patient/answer-review";
import { FocusedMessage, ScreenHeading } from "@/components/patient/patient-shell";
import { useVoiceAnswer } from "@/components/patient/use-voice-answer";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { QuestionPlayer } from "@/lib/question-player";
import type { MicrophoneAccess } from "@/lib/recorder";
import { useQuestionAudio, useSaveAnswer } from "@/patient-api";
import { LIMITS, type PublicQuestion } from "../../../shared/contract";

const CLOCK_TICK_MS = 250;

/** One question. Give it the question id as `key`, so that nothing of the previous one is left. */
export function QuestionScreen({
  token,
  question,
  questionCount,
  microphone,
  player,
  onMicrophoneLost,
}: {
  token: string;
  question: PublicQuestion;
  questionCount: number;
  microphone: MicrophoneAccess;
  player: QuestionPlayer;
  /** Recording was refused; from now on `microphone` should be "unavailable". */
  onMicrophoneLost: () => void;
}) {
  const { t } = useTranslation();
  const playback = usePlayback(token, question.id, player);
  const voice = useVoiceAnswer({ token, question, onStart: playback.stop, onMicrophoneLost });
  const { stage, starting } = voice;
  const [typing, setTyping] = useState(false);
  // Kept here, so that it is still there after a recording made in between.
  const [draft, setDraft] = useState("");

  const record = () => {
    setTyping(false);
    voice.record();
  };
  const type = () => {
    voice.reset();
    setTyping(true);
  };
  const typed = { token, questionId: question.id, draft, onDraft: setDraft };
  const typeButton = voice.typingOffered && (
    <Button variant="outline" disabled={starting} onClick={type}>
      {t("patient.type")}
    </Button>
  );

  return (
    <>
      <div className="flex flex-col gap-2">
        <p className="text-base text-muted-foreground">
          {t("patient.progress", { number: question.number, total: questionCount })}
        </p>
        <ScreenHeading>{question.text}</ScreenHeading>
      </div>
      <Button
        variant="outline"
        // No other button ever takes its place, so a tap here must not hold up the others.
        data-stays
        aria-busy={playback.loading}
        // It would be recorded.
        disabled={starting || stage.name === "recording"}
        onClick={playback.replay}
      >
        {playback.loading ? (
          <LoaderCircle aria-hidden="true" className="size-6 motion-safe:animate-spin" />
        ) : (
          <Volume2 aria-hidden="true" className="size-6" />
        )}
        {t("patient.replay")}
      </Button>
      {playback.error && (
        <p role="alert" className="text-destructive">
          {playback.error}
        </p>
      )}

      {microphone === "unavailable" ? (
        <>
          {voice.refused ? (
            <FocusedMessage>{t("patient.noMicrophone")}</FocusedMessage>
          ) : (
            <p>{t("patient.noMicrophone")}</p>
          )}
          <TypedAnswer {...typed} />
        </>
      ) : typing ? (
        <TypedAnswer {...typed} autoFocus onRecord={record} />
      ) : (
        <>
          {stage.name === "idle" && (
            <>
              {stage.message && <FocusedMessage>{stage.message}</FocusedMessage>}
              <Button disabled={starting} onClick={record}>
                <Mic aria-hidden="true" className="size-6" />
                {t("patient.record")}
              </Button>
              {typeButton}
            </>
          )}
          {stage.name === "recording" && (
            <>
              <RecordingClock />
              <Button autoFocus onClick={voice.stop}>
                <Square aria-hidden="true" className="size-5 fill-current" />
                {t("patient.stop")}
              </Button>
            </>
          )}
          {stage.name === "review" && (
            <AnswerReview
              token={token}
              questionId={question.id}
              transcript={stage.transcript}
              disabled={starting}
              onRecordAgain={() => {
                voice.countFailedAttempt();
                record();
              }}
              onType={voice.typingOffered ? type : undefined}
              onRejected={voice.reset}
            />
          )}
          {stage.name === "nothingHeard" && (
            <>
              <FocusedMessage>{t("patient.nothingHeard")}</FocusedMessage>
              <Button disabled={starting} onClick={record}>
                <Mic aria-hidden="true" className="size-6" />
                {t("patient.recordAgain")}
              </Button>
              {typeButton}
            </>
          )}
          {stage.name === "sendFailed" && (
            <>
              <FocusedMessage className="text-destructive">{stage.message}</FocusedMessage>
              <Button disabled={starting} onClick={() => voice.send(stage.audio)}>
                {t("patient.sendAgain")}
              </Button>
              <Button variant="outline" disabled={starting} onClick={record}>
                {t("patient.recordAgain")}
              </Button>
              {typeButton}
            </>
          )}
          {/* Always present: a live region added together with its text is not announced. */}
          <p role="status" className="flex items-center gap-3 empty:sr-only">
            {stage.name === "recording" && <span className="sr-only">{t("patient.recordingStarted")}</span>}
            {stage.name === "sending" && (
              <>
                <LoaderCircle aria-hidden="true" className="size-6 shrink-0 text-primary motion-safe:animate-spin" />
                <span className="sr-only">{t("patient.recordingEnded")} </span>
                {t("patient.transcribing")}
              </>
            )}
          </p>
        </>
      )}
    </>
  );
}

/** Plays the question once by itself, as soon as it is downloaded, and again on request. */
function usePlayback(token: string, questionId: string, player: QuestionPlayer) {
  const { data: audio, refetch, isFetching } = useQuestionAudio(token, questionId);
  const url = useRef<string | null>(null);
  // Off once the patient has begun to answer: a late question would play into the recording.
  const autoplay = useRef(true);
  // Only a tap reports a problem: without one the patient can read the question and is not waiting for a sound.
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!audio) return;
    const created = URL.createObjectURL(audio);
    url.current = created;
    if (autoplay.current) void player.play(created);
    return () => {
      player.stop();
      url.current = null;
      URL.revokeObjectURL(created);
    };
  }, [audio, player]);

  const replay = async () => {
    setError(null);
    if (url.current) {
      if (!(await player.play(url.current))) setError(errorMessage(null));
      return;
    }
    // The audio plays by itself when it arrives.
    autoplay.current = true;
    const download = await refetch();
    if (download.isError) setError(errorMessage(download.error));
  };

  const stop = () => {
    autoplay.current = false;
    player.stop();
  };

  return { replay, stop, error, loading: isFetching };
}

function RecordingClock() {
  const { t } = useTranslation();
  const [startedAt] = useState(() => performance.now());
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const tick = () =>
      setSeconds(Math.min(Math.floor((performance.now() - startedAt) / 1000), LIMITS.recordingSeconds));
    const timer = setInterval(tick, CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, [startedAt]);

  const elapsed = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return (
    // A timer is not read out on every change.
    <p role="timer" className="flex items-center gap-3 font-medium tabular-nums">
      <span aria-hidden="true" className="size-3 shrink-0 rounded-full bg-destructive motion-safe:animate-pulse" />
      {t("patient.elapsed", { elapsed })}
    </p>
  );
}

function TypedAnswer({
  token,
  questionId,
  draft,
  onDraft,
  autoFocus,
  onRecord,
}: {
  token: string;
  questionId: string;
  draft: string;
  onDraft: (draft: string) => void;
  autoFocus?: boolean;
  /** Left out without a microphone. */
  onRecord?: () => void;
}) {
  const { t } = useTranslation();
  const { save, isPending, error } = useSaveAnswer(token, questionId);
  const text = draft.trim();
  const tooLong = text.length > LIMITS.answerText;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text && !tooLong) save({ method: "text", text });
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="typed-answer" className="text-lg">
          {t("patient.answer")}
        </Label>
        <Textarea
          id="typed-answer"
          autoComplete="off"
          autoFocus={autoFocus}
          value={draft}
          // What is typed while the answer is on its way would be lost.
          readOnly={isPending}
          onChange={(event) => onDraft(event.target.value)}
          aria-invalid={tooLong}
          aria-describedby={tooLong ? "typed-answer-error" : undefined}
          className="min-h-32 bg-card"
        />
        {tooLong && (
          <p id="typed-answer-error" role="alert" className="text-base text-destructive">
            {t("validation.tooLong", { count: LIMITS.answerText })}
          </p>
        )}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {errorMessage(error)}
        </p>
      )}
      <Button type="submit" disabled={isPending || !text || tooLong}>
        {t("patient.next")}
      </Button>
      {onRecord && (
        <Button type="button" variant="outline" disabled={isPending} onClick={onRecord}>
          <Mic aria-hidden="true" className="size-6" />
          {t("patient.record")}
        </Button>
      )}
    </form>
  );
}
