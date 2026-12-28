import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { flushSync } from "react-dom";
import { Link, useNavigate } from "react-router";
import { errorMessage, useCreatePatient } from "@/api";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LIMITS } from "../../shared/contract";

const EARLIEST_BIRTH_DATE = "1900-01-01";

/** Today as the server counts it. The en-CA locale writes dates as YYYY-MM-DD. */
function todayInWarsaw(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function NewPatientPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreatePatient();
  // `isPending` arrives with the next render, too late to stop a double tap.
  const sending = useRef(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [birthDate, setBirthDate] = useState("");
  // A date typed only in part has an empty value, so the field itself has to be asked.
  const [partialDate, setPartialDate] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const today = todayInWarsaw();

  const nameError = (value: string, empty: string) => {
    if (!value.trim()) return empty;
    return value.trim().length > LIMITS.patientName ? t("validation.tooLong", { count: LIMITS.patientName }) : null;
  };
  const dateError = (partial: boolean) => {
    if (partial) return t("newPatient.birthDatePartial");
    if (!birthDate) return null;
    const inRange = /^\d{4}-\d{2}-\d{2}$/.test(birthDate) && birthDate >= EARLIEST_BIRTH_DATE && birthDate <= today;
    return inRange ? null : t("newPatient.birthDateRange");
  };
  const errors = {
    firstName: nameError(firstName, t("newPatient.firstNameEmpty")),
    lastName: nameError(lastName, t("newPatient.lastNameEmpty")),
    birthDate: dateError(partialDate),
  };

  const field = (name: keyof typeof errors) => {
    const error = submitted ? errors[name] : null;
    return {
      props: { id: name, name, "aria-invalid": error !== null, "aria-describedby": error ? `${name}-error` : undefined },
      message: error && (
        <p id={`${name}-error`} className="text-sm text-destructive">
          {error}
        </p>
      ),
    };
  };
  const fields = { firstName: field("firstName"), lastName: field("lastName"), birthDate: field("birthDate") };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;
    const form = event.currentTarget;
    // Asked again here: Enter submits without a blur, and a half-typed date sends no change event.
    const partial = form.querySelector<HTMLInputElement>("#birthDate")!.validity.badInput;
    if (errors.firstName || errors.lastName || dateError(partial)) {
      flushSync(() => {
        setPartialDate(partial);
        setSubmitted(true);
      });
      form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    sending.current = true;
    create.mutate(
      { firstName: firstName.trim(), lastName: lastName.trim(), birthDate: birthDate || null },
      {
        onSuccess: () => navigate("/patients"),
        onSettled: () => {
          sending.current = false;
        },
      },
    );
  };

  return (
    <AppShell title={t("newPatient.title")}>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="firstName">{t("newPatient.firstName")}</Label>
          <Input
            {...fields.firstName.props}
            autoComplete="off"
            value={firstName}
            onChange={(event) => setFirstName(event.target.value)}
          />
          {fields.firstName.message}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="lastName">{t("newPatient.lastName")}</Label>
          <Input
            {...fields.lastName.props}
            autoComplete="off"
            value={lastName}
            onChange={(event) => setLastName(event.target.value)}
          />
          {fields.lastName.message}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="birthDate">{t("newPatient.birthDate")}</Label>
          <Input
            {...fields.birthDate.props}
            type="date"
            min={EARLIEST_BIRTH_DATE}
            max={today}
            value={birthDate}
            onChange={(event) => {
              setBirthDate(event.target.value);
              setPartialDate(event.target.validity.badInput);
            }}
            onBlur={(event) => setPartialDate(event.target.validity.badInput)}
          />
          {fields.birthDate.message}
        </div>
        {create.isError && (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(create.error)}
          </p>
        )}
        <Button type="submit" disabled={create.isPending}>
          {t("newPatient.save")}
        </Button>
        <Button variant="ghost" asChild>
          <Link to="/patients">{t("common.cancel")}</Link>
        </Button>
      </form>
    </AppShell>
  );
}
