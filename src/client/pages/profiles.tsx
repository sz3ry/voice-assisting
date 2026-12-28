import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage, useDeleteProfile, useProfiles } from "@/api";
import { AppShell } from "@/components/app-shell";
import { ConfirmButton } from "@/components/confirm-button";
import { EmptyState, PendingState, RefreshNotice } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { Profile } from "../../shared/contract";

export function ProfilesPage() {
  const { t } = useTranslation();
  const profiles = useProfiles();

  return (
    <AppShell title={t("profiles.title")}>
      <Button asChild>
        <Link to="/profiles/new">
          <Plus aria-hidden="true" />
          {t("profiles.add")}
        </Link>
      </Button>
      {profiles.data && <RefreshNotice query={profiles} />}
      {!profiles.data ? (
        <PendingState query={profiles} />
      ) : profiles.data.length === 0 ? (
        <EmptyState message={t("profiles.empty")} />
      ) : (
        <ul className="flex flex-col gap-3">
          {profiles.data.map((profile) => (
            <ProfileItem key={profile.id} profile={profile} />
          ))}
        </ul>
      )}
    </AppShell>
  );
}

function ProfileItem({ profile }: { profile: Profile }) {
  const { t } = useTranslation();
  const remove = useDeleteProfile();
  const { name } = profile;

  return (
    <li>
      <Card className="relative gap-2 py-3">
        <CardContent className="flex items-center gap-2 pr-2 pl-4">
          {/* The link covers the whole card, and the delete button lies above it. */}
          <Link
            to={`/profiles/${profile.id}`}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-[3px] focus-visible:after:ring-ring/50"
          >
            <span className="min-w-0 flex-1">
              <span className="block font-medium wrap-anywhere">{name}</span>
              <span className="block text-sm text-muted-foreground">
                {t("questions.count", { count: profile.questions.length })}
              </span>
            </span>
            <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          </Link>
          <ConfirmButton
            title={t("profiles.deleteTitle", { name })}
            description={t("profiles.deleteDescription")}
            confirmLabel={t("profiles.deleteConfirm")}
            onConfirm={() => remove.mutate(profile.id)}
          >
            <Button
              variant="ghost"
              size="icon"
              className="relative z-10 text-destructive hover:text-destructive"
              aria-label={t("profiles.delete", { name })}
              disabled={remove.isPending}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          </ConfirmButton>
        </CardContent>
        {remove.isError && (
          <p role="alert" className="px-4 text-sm text-destructive">
            {errorMessage(remove.error)}
          </p>
        )}
      </Card>
    </li>
  );
}
