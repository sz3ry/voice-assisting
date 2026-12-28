import { type FormEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { ApiRequestError, errorMessage, isFresh, useFirst, useProfiles, useSaveProfile } from "@/api";
import { AppShell } from "@/components/app-shell";
import { EmptyState, PendingState } from "@/components/empty-state";
import { useLeaveGuard } from "@/components/leave-guard";
import { areQuestionsEqual, areQuestionsValid, QuestionListEditor } from "@/components/question-list-editor";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LIMITS, type Profile, type ProfileInput } from "../../shared/contract";

export function NewProfilePage() {
  const { t } = useTranslation();

  return (
    <AppShell title={t("profileEditor.newTitle")}>
      <ProfileForm />
    </AppShell>
  );
}

export function EditProfilePage() {
  const { profileId } = useParams();
  return <EditProfile key={profileId} profileId={profileId!} />;
}

function EditProfile({ profileId }: { profileId: string }) {
  const { t } = useTranslation();
  const profiles = useProfiles();
  const fresh = isFresh(profiles);
  const profile = useFirst(fresh ? profiles.data?.find(({ id }) => id === profileId) : undefined);

  return (
    <AppShell title={t("profileEditor.editTitle")}>
      {profile ? (
        <ProfileForm profile={profile} />
      ) : !fresh ? (
        <PendingState query={profiles} />
      ) : (
        <EmptyState message={t("profileEditor.notFound")}>
          <Button variant="outline" asChild>
            <Link to="/profiles">{t("profileEditor.back")}</Link>
          </Button>
        </EmptyState>
      )}
    </AppShell>
  );
}

const EMPTY_PROFILE: ProfileInput = { name: "", questions: [{ text: "", alwaysAsk: false }] };

/** Holds the draft. Later changes of `profile` do not overwrite what was typed. */
function ProfileForm({ profile }: { profile?: Profile }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const save = useSaveProfile();
  // `isPending` arrives with the next render, too late to stop a double tap.
  const sending = useRef(false);
  const saved = profile ?? EMPTY_PROFILE;
  const [name, setName] = useState(saved.name);
  const [questions, setQuestions] = useState(saved.questions);
  const [submitted, setSubmitted] = useState(false);

  const guard = useLeaveGuard(name !== saved.name || !areQuestionsEqual(questions, saved.questions));

  const nameTaken = save.error instanceof ApiRequestError && save.error.code === "profile_name_taken";
  const invalidName = !name.trim()
    ? t("profileEditor.nameEmpty")
    : name.trim().length > LIMITS.profileName
      ? t("validation.tooLong", { count: LIMITS.profileName })
      : null;
  const nameError = nameTaken ? errorMessage(save.error) : submitted ? invalidName : null;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;
    const form = event.currentTarget;
    const focusInvalid = () => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    if (invalidName || !areQuestionsValid(questions)) {
      flushSync(() => setSubmitted(true));
      focusInvalid();
      return;
    }
    sending.current = true;
    const input = {
      name: name.trim(),
      questions: questions.map(({ text, alwaysAsk }) => ({ text: text.trim(), alwaysAsk })),
    };
    save.mutate(
      { id: profile?.id, input },
      {
        onSuccess: () => {
          guard.release();
          navigate("/profiles");
        },
        onError: (error) => {
          // The name field is far above the save button on a long list.
          if (error instanceof ApiRequestError && error.code === "profile_name_taken") {
            form.querySelector("input")?.focus();
          }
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
        <Label htmlFor="profile-name">{t("profileEditor.name")}</Label>
        <Input
          id="profile-name"
          autoComplete="off"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (nameTaken) save.reset();
          }}
          aria-invalid={nameError !== null}
          aria-describedby={nameError ? "profile-name-error" : undefined}
        />
        {nameError && (
          <p id="profile-name-error" className="text-sm text-destructive">
            {nameError}
          </p>
        )}
      </div>
      <QuestionListEditor value={questions} onChange={setQuestions} showErrors={submitted} />
      {save.isError && !nameTaken && (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(save.error)}
        </p>
      )}
      <Button type="submit" disabled={save.isPending}>
        {t("profileEditor.save")}
      </Button>
      <Button variant="ghost" asChild>
        <Link to="/profiles">{t("common.cancel")}</Link>
      </Button>
      {guard.dialog}
    </form>
  );
}
