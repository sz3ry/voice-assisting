import { type ComponentProps, type ReactElement, useRef } from "react";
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

/** For a question that no button opens. The focus goes back to where it was, unless `onCloseAutoFocus` moves it. */
export function ConfirmDialog({
  open,
  onClose,
  onCloseAutoFocus,
  ...content
}: Question & { open: boolean; onClose: () => void } & Pick<
    ComponentProps<typeof AlertDialogContent>,
    "onCloseAutoFocus"
  >) {
  const focused = useRef<Element | null>(null);

  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <Content
        {...content}
        onOpenAutoFocus={() => {
          focused.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event);
          if (event.defaultPrevented) return;
          event.preventDefault();
          if (focused.current instanceof HTMLElement) focused.current.focus();
        }}
      />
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
}: Question & Pick<ComponentProps<typeof AlertDialogContent>, "onOpenAutoFocus" | "onCloseAutoFocus">) {
  const { t } = useTranslation();

  return (
    <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" {...props}>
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
