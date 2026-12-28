import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { errorMessage, useDeletePatient, usePatients } from "@/api";
import { AppShell } from "@/components/app-shell";
import { ConfirmButton } from "@/components/confirm-button";
import { EmptyState, PendingState, RefreshNotice } from "@/components/empty-state";
import { InterviewPanel } from "@/components/interview-panel";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { Patient } from "../../shared/contract";

// Formatted from the text: a `Date` would read it as UTC midnight and could show the day before.
function formatDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${Number(day)}.${month}.${year}`;
}

export function PatientsPage() {
  const { t } = useTranslation();
  const patients = usePatients();

  return (
    <AppShell title={t("patients.title")}>
      <Button asChild>
        <Link to="/patients/new">
          <Plus aria-hidden="true" />
          {t("patients.add")}
        </Link>
      </Button>
      {patients.data && <RefreshNotice query={patients} />}
      {!patients.data ? (
        <PendingState query={patients} />
      ) : patients.data.length === 0 ? (
        <EmptyState message={t("patients.empty")} />
      ) : (
        <ul className="flex flex-col gap-3">
          {patients.data.map((patient) => (
            <PatientItem key={patient.id} patient={patient} />
          ))}
        </ul>
      )}
    </AppShell>
  );
}

function PatientItem({ patient }: { patient: Patient }) {
  const { t } = useTranslation();
  const remove = useDeletePatient();
  const name = `${patient.firstName} ${patient.lastName}`;

  return (
    <li>
      <Card className="gap-3 py-3">
        <CardContent className="flex items-center gap-2 pr-2 pl-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium wrap-anywhere">{name}</p>
            {patient.birthDate && <p className="text-sm text-muted-foreground">{formatDate(patient.birthDate)}</p>}
          </div>
          <ConfirmButton
            title={t("patients.deleteTitle", { name })}
            description={t("patients.deleteDescription")}
            confirmLabel={t("patients.deleteConfirm")}
            onConfirm={() => remove.mutate(patient.id)}
          >
            <Button
              variant="ghost"
              size="icon"
              className="self-start text-muted-foreground hover:text-destructive"
              aria-label={t("patients.delete", { name })}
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
        <CardContent className="px-4">
          <InterviewPanel patient={patient} />
        </CardContent>
      </Card>
    </li>
  );
}
