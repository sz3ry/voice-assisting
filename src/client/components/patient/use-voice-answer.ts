import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiRequestError, errorMessage } from "@/api";
import { type ActiveRecording, type Recording, startRecording } from "@/lib/recorder";
import { isOutOfStep, useTranscribe } from "@/patient-api";
import { LIMITS, type PublicQuestion, TYPING_AFTER_FAILED_ATTEMPTS } from "../../../shared/contract";

const MIN_RECORDING_SECONDS = 1;

type Stage =
  | { name: "idle"; message?: string }
  | { name: "recording" }
  | { name: "sending" }
  | { name: "review"; transcript: string }
  | { name: "nothingHeard" }
  | { name: "sendFailed"; message: string; audio: Blob };

/** The way from a tap to a text. The recording lives only here, in `stage`. */
export function useVoiceAnswer({
  token,
  question,
  onStart,
  onMicrophoneLost,
}: {
  token: string;
  question: PublicQuestion;
  /** Runs before the microphone opens. */
  onStart: () => void;
  onMicrophoneLost: () => void;
}) {
  const { t } = useTranslation();
  const transcribe = useTranscribe(token);
  const [stage, setStage] = useState<Stage>({ name: "idle" });
  /** The browser may be asking for the microphone. */
  const [starting, setStarting] = useState(false);
  const [refused, setRefused] = useState(false);
  // Counted in the same way as on the server, which tells its number only when the question is opened.
  const [failedAttempts, setFailedAttempts] = useState(question.failedAttempts);
  const [unusable, setUnusable] = useState(false);
  const active = useRef<ActiveRecording | null>(null);
  const left = useRef(false);

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      active.current?.discard();
    };
  }, []);

  const countFailedAttempt = () => setFailedAttempts((count) => count + 1);
  const reset = (message?: string) => setStage({ name: "idle", message });

  const record = async () => {
    setStarting(true);
    onStart();
    try {
      const recording = await startRecording({ maxSeconds: LIMITS.recordingSeconds, onEnd: finish });
      if (left.current) return recording.discard();
      active.current = recording;
      setStage({ name: "recording" });
    } catch {
      if (left.current) return;
      reset();
      setRefused(true);
      onMicrophoneLost();
    } finally {
      setStarting(false);
    }
  };

  const finish = ({ audio, seconds }: Recording) => {
    active.current = null;
    if (seconds < MIN_RECORDING_SECONDS || audio.size === 0) reset(t("patient.tooShort"));
    else void send(audio);
  };

  const send = async (audio: Blob) => {
    setStage({ name: "sending" });
    try {
      const { text } = await transcribe.mutateAsync({ questionId: question.id, audio });
      if (text === "") countFailedAttempt();
      setStage(text === "" ? { name: "nothingHeard" } : { name: "review", transcript: text });
    } catch (error) {
      const code = error instanceof ApiRequestError ? error.code : "";
      if (code === "transcription_failed") countFailedAttempt();
      if (code === "unsupported_audio" || code === "payload_too_large") {
        // The same recording would be refused again.
        setUnusable(true);
        reset(errorMessage(error));
      } else if (isOutOfStep(error)) {
        // Seen only when the new state could not be read.
        reset(errorMessage(error));
      } else {
        const known = code === "transcription_failed" || code === "transcription_in_progress";
        setStage({ name: "sendFailed", message: known ? errorMessage(error) : t("patient.sendFailed"), audio });
      }
    }
  };

  return {
    stage,
    starting,
    refused,
    typingOffered: unusable || failedAttempts >= TYPING_AFTER_FAILED_ATTEMPTS,
    record,
    stop: () => active.current?.stop(),
    send,
    reset,
    countFailedAttempt,
  };
}
