import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiRequestError, errorMessage } from "@/api";
import {
  type ActiveRecording,
  type MicrophoneAccess,
  type MicrophoneProblem,
  microphoneProblem,
  type Recording,
  requestMicrophone,
  startRecording,
} from "@/lib/recorder";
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
  microphone,
  onStart,
  onMicrophone,
}: {
  token: string;
  question: PublicQuestion;
  microphone: MicrophoneAccess;
  /** Runs before the microphone opens. */
  onStart: () => void;
  /** Tells what holds for the later questions too, so never "busy". */
  onMicrophone: (access: "granted" | "unavailable") => void;
}) {
  const { t } = useTranslation();
  const transcribe = useTranscribe(token);
  const [stage, setStage] = useState<Stage>({ name: "idle" });
  /** The browser may be asking for the microphone. */
  const [starting, setStarting] = useState(false);
  /** Why the microphone did not open. `failures` counts those on this screen: 0 when it was so from the start. */
  const [problem, setProblem] = useState<{ kind: MicrophoneProblem; failures: number } | null>(
    microphone === "granted" ? null : { kind: microphone, failures: 0 },
  );
  // Counted in the same way as on the server, which tells its number only when the question is opened.
  const [failedAttempts, setFailedAttempts] = useState(question.failedAttempts);
  /** Typing is offered whatever the count: recording has failed for another reason than what was said. */
  const [typingOpen, setTypingOpen] = useState(microphone !== "granted");
  /** The server holds a text of this question. It counts it as rejected when the next recording arrives. */
  const textWaiting = useRef(false);
  /** The patient has rejected that text already. It counts for the offer of typing until the server counts it. */
  const [rejected, setRejected] = useState(false);
  const active = useRef<ActiveRecording | null>(null);
  const left = useRef(false);

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      active.current?.discard();
    };
  }, []);

  // A microphone that was busy at the start is a matter of this question only.
  useEffect(() => {
    if (microphone === "busy") onMicrophone("granted");
  }, [microphone, onMicrophone]);

  const reset = (message?: string) => setStage({ name: "idle", message });

  const microphoneFailed = (kind: MicrophoneProblem) => {
    setProblem((previous) => ({ kind, failures: (previous?.failures ?? 0) + 1 }));
    setTypingOpen(true);
    onMicrophone(kind === "unavailable" ? "unavailable" : "granted");
    // A recording that was not sent yet is still there to be sent.
    if (stage.name !== "sendFailed") reset();
  };
  const microphoneWorks = () => {
    setProblem(null);
    onMicrophone("granted");
  };

  const record = async () => {
    if (stage.name === "review") setRejected(true);
    setStarting(true);
    onStart();
    try {
      const recording = await startRecording({ maxSeconds: LIMITS.recordingSeconds, onEnd: finish });
      if (left.current) return recording.discard();
      active.current = recording;
      microphoneWorks();
      setStage({ name: "recording" });
    } catch (error) {
      if (!left.current) microphoneFailed(microphoneProblem(error));
    } finally {
      setStarting(false);
    }
  };

  /** Asks for a microphone that was refused. Gives `true` when recording is possible again. */
  const askForMicrophone = async (): Promise<boolean> => {
    setStarting(true);
    const access = await requestMicrophone();
    if (left.current) return false;
    setStarting(false);
    if (access === "granted") microphoneWorks();
    else microphoneFailed(access);
    return access !== "unavailable";
  };

  const finish = ({ audio, seconds }: Recording) => {
    active.current = null;
    if (seconds < MIN_RECORDING_SECONDS || audio.size === 0) reset(t("patient.tooShort"));
    else void send(audio);
  };

  /** Call once the server has heard a recording, or has failed to. */
  const countAttempts = (text: string | null) => {
    const failed = (textWaiting.current ? 1 : 0) + (text ? 0 : 1);
    textWaiting.current = Boolean(text);
    setRejected(false);
    setFailedAttempts((count) => count + failed);
  };

  const send = async (audio: Blob) => {
    setStage({ name: "sending" });
    setProblem(null);
    try {
      const { text } = await transcribe.mutateAsync({ questionId: question.id, audio });
      countAttempts(text);
      setStage(text === "" ? { name: "nothingHeard" } : { name: "review", transcript: text });
    } catch (error) {
      const code = error instanceof ApiRequestError ? error.code : "";
      if (code === "transcription_failed") countAttempts(null);
      if (code === "unsupported_audio" || code === "payload_too_large") {
        // The same recording would be refused again.
        setTypingOpen(true);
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
    problem,
    typingOffered: typingOpen || failedAttempts + (rejected ? 1 : 0) >= TYPING_AFTER_FAILED_ATTEMPTS,
    record,
    askForMicrophone,
    stop: () => active.current?.stop(),
    send,
    reset,
    /** Makes room for typing. A recording that was not sent yet stays. */
    setAside: () => {
      setProblem(null);
      if (stage.name !== "sendFailed") reset();
    },
  };
}
