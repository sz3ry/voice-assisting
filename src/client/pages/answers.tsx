import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { ApiRequestError, useAnswers } from "@/api";
import { AppShell } from "@/components/app-shell";
import { EmptyState, PendingState, RefreshNotice } from "@/components/empty-state";
import { useStatusLabel } from "@/components/interview-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { InterviewAnswers } from "../../shared/contract";

export function AnswersPage() {
  const { t } = useTranslation();
  const { interviewId } = useParams();
  const answers = useAnswers(interviewId!);
  // Also after a successful load: the patient may have been deleted since, so the old answers must go.
  const missing = answers.error instanceof ApiRequestError && answers.error.code === "not_found";

  return (
    <AppShell title={t("answers.title")}>
      <Button variant="ghost" className="self-start" asChild>
        <Link to="/patients">
          <ArrowLeft aria-hidden="true" />
          {t("answers.back")}
        </Link>
      </Button>
      {missing ? (
        <EmptyState message={t("answers.notFound")} />
      ) : !answers.data ? (
        <PendingState query={answers} />
      ) : (
        <>
          <RefreshNotice query={answers} />
          <Answers data={answers.data} />
        </>
      )}
    </AppShell>
  );
}

/** Everything typed or said is rendered as plain text. */
function Answers({ data }: { data: InterviewAnswers }) {
  const { t } = useTranslation();
  const statusLabel = useStatusLabel();

  return (
    <>
      <div className="flex flex-col items-start gap-1">
        <p className="text-lg font-medium wrap-anywhere">{data.patientName}</p>
        <p className="text-sm text-muted-foreground wrap-anywhere">{data.interview.profileName}</p>
        <Badge variant="secondary" className="max-w-full text-sm whitespace-normal">
          {statusLabel(data.interview)}
        </Badge>
      </div>
      <ol className="flex flex-col gap-3">
        {data.questions.map(({ id, text, answer }) => (
          <li key={id}>
            <Card className="py-4">
              <CardContent className="flex flex-col gap-2 px-4">
                <h2 className="text-sm font-medium text-muted-foreground wrap-anywhere">{text}</h2>
                {answer ? (
                  <p className="whitespace-pre-wrap wrap-anywhere">{answer.text}</p>
                ) : (
                  <p className="text-muted-foreground italic">{t("answers.none")}</p>
                )}
                {answer?.method === "text" && <p className="text-xs text-muted-foreground">{t("answers.typed")}</p>}
              </CardContent>
            </Card>
          </li>
        ))}
      </ol>
    </>
  );
}
