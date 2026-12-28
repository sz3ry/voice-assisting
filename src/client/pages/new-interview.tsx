import { type FormEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { errorMessage, isFresh, useCreateInterview, useFirst, usePatients, useProfiles } from "@/api";
import { AppShell } from "@/components/app-shell";
import { ConfirmDialog } from "@/components/confirm-button";
import { EmptyState, PendingState } from "@/components/empty-state";
import { useLeaveGuard } from "@/components/leave-guard";
import { areQuestionsEqual, areQuestionsValid, QuestionListEditor } from "@/components/question-list-editor";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { Patient, Profile, QuestionInput } from "../../shared/contract";

export function NewInterviewPage() {
  const { patientId } = useParams();
  return <NewInterview key={patientId} patientId={patientId!} />;
}

function NewInterview({ patientId }: { patientId: string }) {
  const { t } = useTranslation();
  const patients = usePatients();
  const profiles = useProfiles();
  const found = patients.data?.find(({ id }) => id === patientId);
  const ready = isFresh(patients) && isFresh(profiles) && profiles.data?.length;
  // Once the form is there, no refetch takes it away.
  const opened = useFirst(ready ? found : undefined);
  const patient = opened ?? found;

  return (
    <AppShell title={t("newInterview.title")}>
      {!opened && !isFresh(patients) ? (
        <PendingState query={patients} />
      ) : !patient ? (
        <EmptyState message={t("newInterview.patientNotFound")}>
          <Button variant="outline" asChild>
            <Link to="/patients">{t("newInterview.back")}</Link>
          </Button>
        </EmptyState>
      ) : (
        <>
          <p className="font-medium wrap-anywhere">
            {t("newInterview.patient", { name: `${patient.firstName} ${patient.lastName}` })}
          </p>
          {opened ? (
            <InterviewForm patient={opened} profiles={profiles.data ?? []} />
          ) : !isFresh(profiles) ? (
            <PendingState query={profiles} />
          ) : (
            <EmptyState message={t("newInterview.noProfiles")}>
              <Button asChild>
                <Link to="/profiles/new">{t("profiles.add")}</Link>
              </Button>
            </EmptyState>
          )}
        </>
      )}
    </AppShell>
  );
}

/** `questions` is the draft for this interview only; the profile is never changed from here. */
type Draft = { profile: Profile; questions: QuestionInput[] };

function InterviewForm({ patient, profiles }: { patient: Patient; profiles: Profile[] }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateInterview();
  // `isPending` arrives with the next render, too late to stop a double tap.
  const sending = useRef(false);
  const select = useRef<HTMLSelectElement>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [next, setNext] = useState<Profile | null>(null);
  const [submitted, setSubmitted] = useState(false);

  // Compared by content: an edit that was undone is nothing to lose.
  const edited = draft !== null && !areQuestionsEqual(draft.questions, draft.profile.questions);
  const guard = useLeaveGuard(edited);
  // The chosen profile may be deleted elsewhere in the meantime; the draft stays usable.
  const options =
    draft && !profiles.some(({ id }) => id === draft.profile.id) ? [draft.profile, ...profiles] : profiles;

  const load = (profile: Profile) => {
    setDraft({ profile, questions: profile.questions });
    setSubmitted(false);
    create.reset();
  };

  const choose = (id: string) => {
    const profile = profiles.find((candidate) => candidate.id === id);
    if (!profile) return;
    if (edited) setNext(profile);
    else load(profile);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current || !draft) return;
    const form = event.currentTarget;
    if (!areQuestionsValid(draft.questions)) {
      flushSync(() => setSubmitted(true));
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    sending.current = true;
    const input = {
      profileName: draft.profile.name,
      questions: draft.questions.map(({ text, alwaysAsk }) => ({ text: text.trim(), alwaysAsk })),
    };
    create.mutate(
      { patientId: patient.id, input },
      {
        onSuccess: () => {
          guard.release();
          navigate("/patients");
        },
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="interview-profile">{t("newInterview.profile")}</Label>
        <select
          id="interview-profile"
          ref={select}
          disabled={create.isPending}
          value={draft?.profile.id ?? ""}
          onChange={(event) => choose(event.target.value)}
          className="h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <option value="" disabled>
            {t("newInterview.chooseProfile")}
          </option>
          {options.map((profile) => (
            <option key={profile.id} value={profile.id}>
              {profile.name}
            </option>
          ))}
        </select>
      </div>
      {draft && (
        <>
          <QuestionListEditor
            key={draft.profile.id}
            value={draft.questions}
            onChange={(questions) => setDraft({ ...draft, questions })}
            showErrors={submitted}
          />
          {create.isError && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage(create.error)}
            </p>
          )}
          <Button type="submit" disabled={create.isPending}>
            {t("interview.create")}
          </Button>
        </>
      )}
      <Button variant="ghost" asChild>
        <Link to="/patients">{t("common.cancel")}</Link>
      </Button>
      <ConfirmDialog
        open={next !== null}
        title={t("newInterview.switchTitle")}
        description={t("newInterview.switchDescription")}
        confirmLabel={t("newInterview.switchConfirm")}
        onConfirm={() => next && load(next)}
        onClose={() => setNext(null)}
        // No button opened the dialog, so the focus has to be sent back by hand.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          select.current?.focus();
        }}
      />
      {guard.dialog}
    </form>
  );
}
