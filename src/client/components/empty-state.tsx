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

/** What a page shows while it has no data to show: the request is running or has failed. */
export function PendingState({ query }: { query: { isError: boolean; error: unknown; refetch: () => unknown } }) {
  const { t } = useTranslation();

  if (!query.isError) {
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
