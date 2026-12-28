/** Test helpers: the real routes over a faked `fetch`. Import only from tests. */
import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { spyOn } from "bun:test";
import { MemoryRouter, useLocation } from "react-router";
import { createQueryClient } from "./api";
import { AppRoutes } from "./app";

export type ApiCall = { method: string; path: string; body: unknown };

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

export function apiError(code: string, status: number): Response {
  return json({ error: { code } }, status);
}

export function fakeApi(handler: (call: ApiCall) => Response | Promise<Response>): ApiCall[] {
  const calls: ApiCall[] = [];
  spyOn(globalThis, "fetch").mockImplementation((async (path: string, init?: RequestInit) => {
    const call = {
      method: init?.method ?? "GET",
      path,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch);
  return calls;
}

function CurrentPath() {
  return <span data-testid="path">{useLocation().pathname}</span>;
}

export function renderApp(path: string) {
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
        <CurrentPath />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return user;
}
