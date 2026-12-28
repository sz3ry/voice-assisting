import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage, useDeleteProfile, useProfiles } from "@/api";
import { AppShell } from "@/components/app-shell";
import { ConfirmButton } from "@/components/confirm-button";
import { EmptyState, PendingState } from "@/components/empty-state";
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
      <Card className="gap-2 py-3">
        <CardContent className="flex items-center gap-2 pr-2 pl-4">
          <Link to={`/profiles/${profile.id}`} className="min-h-11 min-w-0 flex-1 rounded-md">
            <span className="block font-medium wrap-anywhere">{name}</span>
            <span className="block text-sm text-muted-foreground">
              {t("questions.count", { count: profile.questions.length })}
            </span>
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
              className="text-destructive hover:text-destructive"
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
