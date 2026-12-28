import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorMessage } from "@/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export function EmptyState({ message, children }: { message: string; children?: ReactNode }) {
  return (
    <Card>
      <CardContent className="flex flex-col items-center gap-4 text-center text-muted-foreground">
        <p>{message}</p>
        {children}
      </CardContent>
    </Card>
  );
}

type Query = { isError: boolean; isFetching: boolean; error: unknown; refetch: () => unknown };

/** What a page shows while it has no data to show: the request is running or has failed. */
export function PendingState({ query }: { query: Query }) {
  const { t } = useTranslation();

  if (!query.isError || query.isFetching) {
    return (
      <p role="status" className="py-6 text-center text-muted-foreground">
        {t("common.loading")}
      </p>
    );
  }
  return (
    <EmptyState message={errorMessage(query.error)}>
      <Button variant="outline" onClick={() => query.refetch()}>
        {t("common.retry")}
      </Button>
    </EmptyState>
  );
}

/** For a list that stays on the page although its last refetch failed. */
export function RefreshNotice({ query }: { query: Query }) {
  const { t } = useTranslation();
  if (!query.isError) return null;

  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
      <p role="alert" className="text-sm text-destructive">
        {t("common.refreshFailed")}
      </p>
      <Button variant="outline" onClick={() => query.refetch()}>
        {t("common.retry")}
      </Button>
    </div>
  );
}
