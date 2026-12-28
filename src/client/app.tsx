import "./i18n";
import { useTranslation } from "react-i18next";
import { Navigate, Route, Routes } from "react-router";
import { AppShell } from "@/components/app-shell";
import { NewInterviewPage } from "@/pages/new-interview";
import { NewPatientPage } from "@/pages/new-patient";
import { PatientsPage } from "@/pages/patients";
import { EditProfilePage, NewProfilePage } from "@/pages/profile-editor";
import { ProfilesPage } from "@/pages/profiles";

export function AppRoutes() {
  const { t } = useTranslation();

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/patients" replace />} />
      <Route path="/patients" element={<PatientsPage />} />
      <Route path="/patients/new" element={<NewPatientPage />} />
      <Route path="/patients/:patientId/interviews/new" element={<NewInterviewPage />} />
      <Route path="/profiles" element={<ProfilesPage />} />
      <Route path="/profiles/new" element={<NewProfilePage />} />
      <Route path="/profiles/:profileId" element={<EditProfilePage />} />
      <Route path="*" element={<AppShell title={t("notFound.title")} />} />
    </Routes>
  );
}
