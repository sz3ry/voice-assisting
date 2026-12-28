/** Test helpers: the real routes over a faked `fetch`. Import only from tests. */
import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Mock, mock, spyOn } from "bun:test";
import { createMemoryRouter, Outlet, RouterProvider, useLocation, useNavigate } from "react-router";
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
      // A recording is not JSON and is passed on as it is.
      body: typeof init?.body === "string" ? JSON.parse(init.body) : (init?.body ?? undefined),
    };
    calls.push(call);
    return handler(call);
  }) as typeof fetch);
  return calls;
}

/**
 * Sets the microphone of the browser. "missing" is a page opened over plain HTTP, which has no `mediaDevices`.
 * `tracks` holds one track for every time the microphone was opened.
 */
export function fakeMicrophone(state: "granted" | "refused" | "missing") {
  const tracks: (EventTarget & { stop: Mock<() => void> })[] = [];
  const getUserMedia = mock(async (_constraints: MediaStreamConstraints) => {
    if (state === "refused") throw new DOMException("denied", "NotAllowedError");
    const track = Object.assign(new EventTarget(), { stop: mock(() => {}) });
    tracks.push(track);
    return { getTracks: () => [track] } as unknown as MediaStream;
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: state === "missing" ? undefined : { getUserMedia },
  });
  return { getUserMedia, tracks };
}

/** Replaces `MediaRecorder`. Each recording holds its own number as its sound: "sound 1", "sound 2" and so on. */
export function fakeMediaRecorder(supported = ["audio/webm;codecs=opus", "audio/mp4"]) {
  const fake = {
    recorders: [] as FakeRecorder[],
    /** While set, a stopped recorder keeps its data until the test calls `finish`. */
    hold: false,
    reportedType: null as string | null,
  };

  // A recorder may finish after its test file, when the global `Event` is no longer that of the page.
  const PageEvent = Event;

  class FakeRecorder extends EventTarget {
    static isTypeSupported = (type: string) => supported.includes(type);
    state: RecordingState = "inactive";
    readonly mimeType: string;
    sound: string;

    constructor(
      readonly stream: MediaStream,
      readonly options: MediaRecorderOptions,
    ) {
      super();
      this.mimeType = fake.reportedType ?? options.mimeType!;
      this.sound = `sound ${fake.recorders.push(this)}`;
    }

    start() {
      this.state = "recording";
    }

    stop() {
      if (this.state === "inactive") throw new DOMException("inactive", "InvalidStateError");
      this.state = "inactive";
      if (!fake.hold) setTimeout(() => this.finish(), 0);
    }

    finish() {
      this.state = "inactive";
      act(() => {
        this.dispatchEvent(Object.assign(new PageEvent("dataavailable"), { data: new Blob([this.sound]) }));
        this.dispatchEvent(new PageEvent("stop"));
      });
    }
  }

  Object.defineProperty(globalThis, "MediaRecorder", { configurable: true, value: FakeRecorder });
  return fake;
}

/** Stops `performance.now`; it then moves only by `advance`. */
export function fakeClock() {
  let now = 1000;
  spyOn(performance, "now").mockImplementation(() => now);
  return {
    advance(seconds: number) {
      now += seconds * 1000;
    },
  };
}

/** Holds back the time limits of requests, so that a test decides when one is reached. Shorter timers run as usual. */
export function holdTimeouts() {
  const { setTimeout: start, clearTimeout: stop } = globalThis;
  const held = new Map<unknown, { callback: () => void; ms: number }>();
  spyOn(globalThis, "setTimeout").mockImplementation(((callback: () => void, ms = 0) => {
    // The query client drops unused data after five minutes.
    if (ms < 30_000 || ms > 180_000) return start(callback, ms);
    const id = {};
    held.set(id, { callback, ms });
    return id;
  }) as unknown as typeof setTimeout);
  // Testing Library would take it for the fake timers of the test runner.
  Object.defineProperty(globalThis.setTimeout, "_isMockFunction", { value: false });
  spyOn(globalThis, "clearTimeout").mockImplementation(((id: never) => {
    if (!held.delete(id)) stop(id);
  }) as typeof clearTimeout);
  return {
    waiting: () => [...held.values()].map(({ ms }) => ms),
    fire(ms: number) {
      for (const [id, timer] of [...held]) {
        if (timer.ms !== ms) continue;
        held.delete(id);
        timer.callback();
      }
    },
  };
}

function WithTestControls() {
  const navigate = useNavigate();

  return (
    <>
      <Outlet />
      <span data-testid="path">{useLocation().pathname}</span>
      {/* Stands for the back button of the browser. */}
      <button data-testid="back" onClick={() => navigate(-1)} />
    </>
  );
}

/** Opens the last of `paths`; the ones before it are the history. */
export function renderApp(paths: string | string[], client: QueryClient = createQueryClient()) {
  const user = userEvent.setup();
  const router = createMemoryRouter([{ element: <WithTestControls />, children: routes }], {
    initialEntries: [paths].flat(),
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return user;
}

/** Repeats every query and waits until the page has rendered the outcome. */
export async function refetchAll(client: QueryClient) {
  await act(async () => {
    await client.refetchQueries();
    // The query client tells its observers in a later task.
    await Bun.sleep(5);
  });
}
