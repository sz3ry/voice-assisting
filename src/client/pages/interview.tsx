import { useState } from "react";
import { useParams } from "react-router";
import { ApiRequestError } from "@/api";
import { PendingState } from "@/components/empty-state";
import { ClosingScreen, PatientShell } from "@/components/patient/patient-shell";
import { QuestionScreen } from "@/components/patient/question-screen";
import { StartScreen } from "@/components/patient/start-screen";
import { createQuestionPlayer } from "@/lib/question-player";
import type { MicrophoneAccess } from "@/lib/recorder";
import { usePublicInterview } from "@/patient-api";

export function InterviewPage() {
  const { token } = useParams();
  return (
    <PatientShell>
      <Interview key={token} token={token!} />
    </PatientShell>
  );
}

/** Shows the screen that the state on the server calls for. */
function Interview({ token }: { token: string }) {
  const query = usePublicInterview(token);
  // Both last for the whole visit. The microphone is known after the first tap on the start screen.
  const [player] = useState(createQuestionPlayer);
  const [microphone, setMicrophone] = useState<MicrophoneAccess | null>(null);

  // Also with earlier data: the interview may have been deleted meanwhile.
  if (query.error instanceof ApiRequestError && query.error.code === "not_found") {
    return <ClosingScreen reason="unknown" />;
  }
  const interview = query.data;
  if (!interview) return <PendingState query={query} />;

  if (interview.status === "in_progress" && microphone) {
    return (
      <QuestionScreen
        key={interview.question.id}
        token={token}
        question={interview.question}
        questionCount={interview.questionCount}
        microphone={microphone}
        player={player}
        onMicrophoneLost={() => setMicrophone("unavailable")}
      />
    );
  }
  if (interview.status === "ready" || interview.status === "in_progress") {
    return (
      <StartScreen
        token={token}
        started={interview.status === "in_progress"}
        player={player}
        onMicrophone={setMicrophone}
      />
    );
  }
  return <ClosingScreen reason={interview.status} />;
}
