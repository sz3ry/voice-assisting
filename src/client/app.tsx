import { useTranslation } from "react-i18next";
import { Navigate, Outlet, type RouteObject } from "react-router";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { AnswersPage } from "@/pages/answers";
import { NewInterviewPage } from "@/pages/new-interview";
import { NewPatientPage } from "@/pages/new-patient";
import { PatientsPage } from "@/pages/patients";
import { EditProfilePage, NewProfilePage } from "@/pages/profile-editor";
import { ProfilesPage } from "@/pages/profiles";
import "./i18n";

function NotFoundPage() {
  const { t } = useTranslation();
  return <AppShell title={t("notFound.title")} />;
}

/** Replaces the router's own page for a crash, which is English and shows the stack. */
function CrashPage() {
  const { t } = useTranslation();
  return (
    <AppShell title={t("app.title")}>
      <EmptyState message={t("errors.unknown")} />
    </AppShell>
  );
}

export const routes: RouteObject[] = [
  {
    element: <Outlet />,
    errorElement: <CrashPage />,
    children: [
      { path: "/", element: <Navigate to="/patients" replace /> },
      { path: "/patients", element: <PatientsPage /> },
      { path: "/patients/new", element: <NewPatientPage /> },
      { path: "/patients/:patientId/interviews/new", element: <NewInterviewPage /> },
      { path: "/interviews/:interviewId/report", element: <AnswersPage /> },
      { path: "/profiles", element: <ProfilesPage /> },
      { path: "/profiles/new", element: <NewProfilePage /> },
      { path: "/profiles/:profileId", element: <EditProfilePage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];
