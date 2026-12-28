import { useTranslation } from "react-i18next";
import { Navigate, Outlet, type RouteObject } from "react-router";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { PatientCrashPage, UnknownLinkPage } from "@/components/patient/patient-shell";
import { AnswersPage } from "@/pages/answers";
import { InterviewPage } from "@/pages/interview";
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
  // The patient's side is apart, so that not even a crash or a damaged link leads to the operator's pages.
  {
    path: "/i",
    errorElement: <PatientCrashPage />,
    children: [
      { path: ":token", element: <InterviewPage /> },
      { index: true, element: <UnknownLinkPage /> },
      { path: "*", element: <UnknownLinkPage /> },
    ],
  },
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
