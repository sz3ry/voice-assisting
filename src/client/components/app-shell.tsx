import { ClipboardList, Users } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";
import { cn } from "@/lib/utils";

export function AppShell({ title, children }: { title: string; children?: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const isWithin = (section: string) => pathname === section || pathname.startsWith(`${section}/`);
  const items = [
    // The interviews are reached from the patients and have no list of their own.
    { to: "/patients", label: t("navigation.patients"), Icon: Users, active: ["/patients", "/interviews"].some(isWithin) },
    { to: "/profiles", label: t("navigation.profiles"), Icon: ClipboardList, active: isWithin("/profiles") },
  ];

  return (
    <>
      <main className="mx-auto flex w-full max-w-[480px] flex-col gap-4 pt-[calc(env(safe-area-inset-top)+1.5rem)] pr-[max(1rem,env(safe-area-inset-right))] pb-[calc(var(--navigation-height)+env(safe-area-inset-bottom)+1.5rem)] pl-[max(1rem,env(safe-area-inset-left))]">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {children}
      </main>
      <nav
        aria-label={t("navigation.label")}
        className="fixed inset-x-0 bottom-0 border-t bg-card pb-[env(safe-area-inset-bottom)]"
      >
        <ul className="mx-auto flex h-(--navigation-height) max-w-[480px]">
          {items.map(({ to, label, Icon, active }) => (
            <li key={to} className="flex-1">
              <Link
                to={to}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-1 text-sm",
                  active ? "font-semibold text-primary" : "text-muted-foreground",
                )}
              >
                <Icon aria-hidden="true" className="size-5" />
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
