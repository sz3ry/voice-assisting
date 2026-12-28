import { LoaderCircle, Mic, Square, Volume2 } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type ApiRequestError, errorMessage } from "@/api";
import { AnswerReview, UnsureAnswer } from "@/components/patient/answer-review";
import { FocusedMessage, ScreenHeading } from "@/components/patient/patient-shell";
import { useVoiceAnswer } from "@/components/patient/use-voice-answer";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { QuestionPlayer } from "@/lib/question-player";
import type { MicrophoneAccess, MicrophoneProblem } from "@/lib/recorder";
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
  onMicrophone,
}: {
  token: string;
  question: PublicQuestion;
  questionCount: number;
  microphone: MicrophoneAccess;
  player: QuestionPlayer;
  /** Runs when the microphone was refused or works again. Must stay the same function. */
  onMicrophone: (access: MicrophoneAccess) => void;
}) {
  const { t } = useTranslation();
  const playback = usePlayback(token, question.id, player);
  const voice = useVoiceAnswer({ token, question, microphone, onStart: playback.stop, onMicrophone });
  const { stage, starting, problem } = voice;
  const answer = useSaveAnswer(token, question.id);
  const [typing, setTyping] = useState(false);
  // Kept here, so that it is still there after a recording made in between.
  const [draft, setDraft] = useState("");

  const unavailable = microphone === "unavailable";
  const showField = typing || (unavailable && stage.name === "idle");
  const shownProblem = showField ? unavailable && "unavailable" : problem?.kind;

  const type = () => {
    answer.clearError();
    voice.setAside();
    setTyping(true);
  };
  const leaveField = () => {
    answer.clearError();
    setTyping(false);
  };
  const record = () => {
    leaveField();
    voice.record();
  };
  const tryMicrophone = async () => {
    if (await voice.askForMicrophone()) leaveField();
  };
  /** The server no longer has the text, so only a new recording can be saved. */
  const onRefused = (error: ApiRequestError) => {
    if (error.code === "transcript_changed") voice.reset(errorMessage(error));
  };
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

      {!answer.unsure && shownProblem && (
        <MicrophoneMessage key={problem?.failures} kind={shownProblem} focused={Boolean(problem?.failures)} />
      )}
      {answer.unsure ? (
        <UnsureAnswer
          text={answer.unsure.answer.text}
          failures={answer.unsure.failures}
          sending={answer.isPending}
          onSendAgain={() => answer.resend(onRefused)}
        />
      ) : showField ? (
        <TypedAnswer
          draft={draft}
          onDraft={setDraft}
          autoFocus={typing}
          saving={answer.isPending}
          disabled={starting}
          error={answer.error}
          onSave={(text) => answer.save({ method: "text", text })}
        >
          {stage.name === "sendFailed" && (
            <Button
              type="button"
              variant="outline"
              disabled={starting || answer.isPending}
              onClick={leaveField}
            >
              {t("patient.backToRecording")}
            </Button>
          )}
          {(unavailable || stage.name !== "sendFailed") && (
            <Button
              type="button"
              variant="outline"
              disabled={starting || answer.isPending}
              onClick={unavailable ? tryMicrophone : record}
            >
              <Mic aria-hidden="true" className="size-6" />
              {t(unavailable ? "patient.tryMicrophone" : "patient.record")}
            </Button>
          )}
        </TypedAnswer>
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
              transcript={stage.transcript}
              disabled={starting || answer.isPending}
              error={answer.error}
              onAccept={() => answer.save({ method: "voice", text: stage.transcript }, onRefused)}
              onRecordAgain={record}
              onType={voice.typingOffered ? type : undefined}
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

function MicrophoneMessage({ kind, focused }: { kind: MicrophoneProblem; focused: boolean }) {
  const { t } = useTranslation();
  const message = t(kind === "busy" ? "patient.microphoneBusy" : "patient.noMicrophone");
  return focused ? <FocusedMessage>{message}</FocusedMessage> : <p>{message}</p>;
}

function TypedAnswer({
  draft,
  onDraft,
  autoFocus,
  saving,
  disabled,
  error,
  onSave,
  children,
}: {
  draft: string;
  onDraft: (draft: string) => void;
  autoFocus: boolean;
  saving: boolean;
  /** The text can be changed, but not sent. */
  disabled: boolean;
  /** Why the text was not saved. */
  error: Error | null;
  onSave: (text: string) => void;
  /** The ways back to recording. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const text = draft.trim();
  const tooLong = text.length > LIMITS.answerText;
  const blocked = saving || disabled || !text || tooLong;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!blocked) onSave(text);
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
          readOnly={saving}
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
      <Button type="submit" disabled={blocked}>
        {t("patient.next")}
      </Button>
      {children}
    </form>
  );
}
