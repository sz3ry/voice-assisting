/** Test helpers: the real routes over a faked `fetch`. Import only from tests. */
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { spyOn } from "bun:test";
import { createMemoryRouter, Outlet, RouterProvider, useLocation } from "react-router";
import { createQueryClient } from "./api";
import { routes } from "./app";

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

function WithCurrentPath() {
  return (
    <>
      <Outlet />
      <span data-testid="path">{useLocation().pathname}</span>
    </>
  );
}

export function renderApp(path: string) {
  return renderWithRouter(path).user;
}

/** For tests that need the history (the last of `paths` is open) or a cache that is already filled. */
export function renderWithRouter(paths: string | string[], client: QueryClient = createQueryClient()) {
  const user = userEvent.setup();
  const router = createMemoryRouter([{ element: <WithCurrentPath />, children: routes }], {
    initialEntries: [paths].flat(),
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { user, router };
}

/** Repeats every query and waits until the page has rendered the outcome. */
export async function refetchAll(client: QueryClient) {
  await act(async () => {
    await client.refetchQueries();
    // The query client tells its observers in a later task.
    await Bun.sleep(5);
  });
}
