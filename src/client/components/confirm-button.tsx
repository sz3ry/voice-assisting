import type { ComponentProps, ReactElement } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type Question = {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
};

/** `children` is the button that opens the question; `onConfirm` runs only after the answer is yes. */
export function ConfirmButton({ children, ...question }: Question & { children: ReactElement }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
      <Content {...question} />
    </AlertDialog>
  );
}

/** For a question that no button opens. */
export function ConfirmDialog({
  open,
  onClose,
  ...content
}: Question & { open: boolean; onClose: () => void } & Pick<
    ComponentProps<typeof AlertDialogContent>,
    "onCloseAutoFocus"
  >) {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <Content {...content} />
    </AlertDialog>
  );
}

function Content({
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  ...props
}: Question & Pick<ComponentProps<typeof AlertDialogContent>, "onCloseAutoFocus">) {
  const { t } = useTranslation();

  return (
    <AlertDialogContent
      className="max-h-[calc(100dvh-2rem)] max-w-[min(480px,calc(100%-2rem))] overflow-y-auto"
      {...props}
    >
      <AlertDialogHeader>
        <AlertDialogTitle className="wrap-anywhere">{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>{cancelLabel ?? t("common.cancel")}</AlertDialogCancel>
        <AlertDialogAction variant="destructive" onClick={onConfirm}>
          {confirmLabel}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  );
}
