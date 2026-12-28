import "./i18n";
import { useTranslation } from "react-i18next";
import { Navigate, Route, Routes } from "react-router";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent } from "@/components/ui/card";

export function AppRoutes() {
  const { t } = useTranslation();

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/patients" replace />} />
      <Route
        path="/patients"
        element={
          <AppShell title={t("patients.title")}>
            <EmptyState message={t("patients.empty")} />
          </AppShell>
        }
      />
      <Route
        path="/profiles"
        element={
          <AppShell title={t("profiles.title")}>
            <EmptyState message={t("profiles.empty")} />
          </AppShell>
        }
      />
      <Route path="*" element={<AppShell title={t("notFound.title")} />} />
    </Routes>
  );
}

function EmptyState({ message }: { message: string }) {
  return (
    <Card>
      <CardContent className="text-center text-muted-foreground">{message}</CardContent>
    </Card>
  );
}
