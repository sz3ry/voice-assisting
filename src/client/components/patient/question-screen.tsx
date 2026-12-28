import { Volume2 } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "@/api";
import { ScreenHeading } from "@/components/patient/patient-shell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { QuestionPlayer } from "@/lib/question-player";
import type { MicrophoneAccess } from "@/lib/recorder";
import { useQuestionAudio, useSaveAnswer } from "@/patient-api";
import { LIMITS, type PublicQuestion } from "../../../shared/contract";

/** One question. Give it the question id as `key`, so that nothing of the previous one is left. */
export function QuestionScreen({
  token,
  question,
  questionCount,
  microphone,
  player,
}: {
  token: string;
  question: PublicQuestion;
  questionCount: number;
  microphone: MicrophoneAccess;
  player: QuestionPlayer;
}) {
  const { t } = useTranslation();
  const playback = usePlayback(token, question.id, player);

  return (
    <>
      <div className="flex flex-col gap-2">
        <p className="text-base text-muted-foreground">
          {t("patient.progress", { number: question.number, total: questionCount })}
        </p>
        <ScreenHeading>{question.text}</ScreenHeading>
      </div>
      <Button variant="outline" onClick={playback.replay}>
        <Volume2 aria-hidden="true" className="size-6" />
        {t("patient.replay")}
      </Button>
      {playback.error && (
        <p role="alert" className="text-destructive">
          {playback.error}
        </p>
      )}
      {microphone === "unavailable" && <p>{t("patient.noMicrophone")}</p>}
      <TypedAnswer token={token} questionId={question.id} />
    </>
  );
}

/** Plays the question once by itself, as soon as it is downloaded, and again on request. */
function usePlayback(token: string, questionId: string, player: QuestionPlayer) {
  const { data: audio, refetch } = useQuestionAudio(token, questionId);
  const url = useRef<string | null>(null);
  // Only a tap reports a problem: without one the patient can read the question and is not waiting for a sound.
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!audio) return;
    const created = URL.createObjectURL(audio);
    url.current = created;
    void player.play(created);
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
    const download = await refetch();
    if (download.isError) setError(errorMessage(download.error));
  };

  return { replay, error };
}

function TypedAnswer({ token, questionId }: { token: string; questionId: string }) {
  const { t } = useTranslation();
  const save = useSaveAnswer(token);
  // `isPending` arrives with the next render, too late to stop a double tap.
  const sending = useRef(false);
  const [draft, setDraft] = useState("");
  const text = draft.trim();
  const tooLong = text.length > LIMITS.answerText;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (sending.current || !text || tooLong) return;
    sending.current = true;
    save.mutate(
      { questionId, answer: { method: "text", text } },
      {
        onSettled: () => {
          sending.current = false;
        },
      },
    );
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
          value={draft}
          // What is typed while the answer is on its way would be lost.
          readOnly={save.isPending}
          onChange={(event) => setDraft(event.target.value)}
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
      {save.isError && (
        <p role="alert" className="text-destructive">
          {errorMessage(save.error)}
        </p>
      )}
      <Button type="submit" disabled={save.isPending || !text || tooLong}>
        {t("patient.next")}
      </Button>
    </form>
  );
}
