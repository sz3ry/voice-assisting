// @vitest-environment happy-dom
import { afterEach, expect, mock, test } from "bun:test";
import { fakeClock, fakeMediaRecorder, fakeMicrophone } from "../test-app";
import { type Recording, requestMicrophone, startRecording } from "./recorder";

afterEach(() => {
  mock.restore();
  Reflect.deleteProperty(navigator, "wakeLock");
});

async function record() {
  const microphone = fakeMicrophone("granted");
  const recorder = fakeMediaRecorder();
  const clock = fakeClock();
  const onEnd = mock((_recording: Recording) => {});
  const active = await startRecording({ maxSeconds: 180, onEnd });
  return { ...microphone, active, clock, onEnd, recorder };
}

/** Long enough for the events of the fake recorder and shorter than one check of the limit. */
const settle = () => Bun.sleep(5);

async function ended(onEnd: { mock: { calls: Recording[][] } }) {
  while (onEnd.mock.calls.length === 0) await Bun.sleep(1);
  await settle();
  expect(onEnd.mock.calls).toHaveLength(1);
  return onEnd.mock.calls[0]![0]!;
}

test("lets go of the microphone as soon as it is granted", async () => {
  const { getUserMedia, tracks } = fakeMicrophone("granted");
  fakeMediaRecorder();

  expect(await requestMicrophone()).toBe("granted");
  expect(getUserMedia.mock.calls).toEqual([[{ audio: true }]]);
  expect(tracks[0]!.stop).toHaveBeenCalledTimes(1);
});

test.each(["refused", "missing"] as const)("reports a %s microphone as unavailable", async (state) => {
  fakeMicrophone(state);

  expect(await requestMicrophone()).toBe("unavailable");
});

test.each([
  ["NotAllowedError", "unavailable"],
  ["SecurityError", "unavailable"],
  ["NotReadableError", "busy"],
  ["NotFoundError", "busy"],
  ["AbortError", "busy"],
] as const)("reports a microphone that fails with %s as %s", async (name, access) => {
  const { getUserMedia } = fakeMicrophone("granted");
  fakeMediaRecorder();
  getUserMedia.mockImplementation(() => Promise.reject(new DOMException("no", name)));

  expect(await requestMicrophone()).toBe(access);
});

test.each([
  ["cannot record", () => Reflect.deleteProperty(globalThis, "MediaRecorder")],
  ["supports no recording type", () => fakeMediaRecorder([])],
])("does not ask for the microphone in a browser that %s", async (_name, limitBrowser) => {
  const { getUserMedia } = fakeMicrophone("granted");
  fakeMediaRecorder();
  limitBrowser();

  expect(await requestMicrophone()).toBe("unavailable");
  expect(getUserMedia).not.toHaveBeenCalled();
});

test("records until it is stopped and then lets go of the microphone", async () => {
  const { active, clock, onEnd, recorder, tracks } = await record();
  expect(recorder.recorders).toHaveLength(1);
  expect(recorder.recorders[0]!.state).toBe("recording");
  expect(recorder.recorders[0]!.options).toEqual({
    mimeType: "audio/webm;codecs=opus",
    audioBitsPerSecond: 64_000,
  });
  expect(tracks[0]!.stop).not.toHaveBeenCalled();

  clock.advance(2.5);
  active.stop();
  active.stop();

  const { audio, seconds } = await ended(onEnd);
  expect(await audio.text()).toBe("sound 1");
  expect(audio.type).toBe("audio/webm;codecs=opus");
  expect(seconds).toBe(2.5);
  expect(tracks[0]!.stop).toHaveBeenCalled();
});

test("uses mp4 where webm is not supported and keeps the type the recorder reports", async () => {
  fakeMicrophone("granted");
  const recorder = fakeMediaRecorder(["audio/mp4"]);
  for (const [reported, expected] of [
    ["audio/mp4;codecs=mp4a.40.2", "audio/mp4;codecs=mp4a.40.2"],
    // Some browsers report nothing.
    ["", "audio/mp4"],
  ] as const) {
    recorder.reportedType = reported;
    const onEnd = mock((_recording: Recording) => {});
    (await startRecording({ maxSeconds: 180, onEnd })).stop();
    expect((await ended(onEnd)).audio.type).toBe(expected);
  }
  expect(recorder.recorders[0]!.options.mimeType).toBe("audio/mp4");
});

test("ends by itself at the limit, by the time that has passed", async () => {
  const { clock, onEnd, recorder } = await record();
  clock.advance(179.999);
  await Bun.sleep(300);
  expect(recorder.recorders[0]!.state).toBe("recording");

  clock.advance(0.001);
  expect((await ended(onEnd)).seconds).toBe(180);
});

test("keeps what was recorded when the microphone is taken away", async () => {
  const { clock, onEnd, tracks } = await record();
  clock.advance(4);
  tracks[0]!.dispatchEvent(new Event("ended"));

  const { audio, seconds } = await ended(onEnd);
  expect(await audio.text()).toBe("sound 1");
  expect(seconds).toBe(4);
});

test("keeps what was recorded when the recorder stops by itself or fails", async () => {
  const stopped = await record();
  stopped.clock.advance(3);
  stopped.recorder.recorders[0]!.finish();
  stopped.tracks[0]!.dispatchEvent(new Event("ended"));
  expect((await ended(stopped.onEnd)).seconds).toBe(3);
  mock.restore();

  const failed = await record();
  failed.recorder.recorders[0]!.dispatchEvent(new Event("error"));
  expect(await (await ended(failed.onEnd)).audio.text()).toBe("sound 1");
  expect(failed.tracks[0]!.stop).toHaveBeenCalled();
});

test("reports nothing after a discard, also when it was being stopped", async () => {
  const { active, onEnd, recorder, tracks } = await record();
  active.stop();
  active.discard();
  active.discard();

  expect(tracks[0]!.stop).toHaveBeenCalled();
  expect(recorder.recorders[0]!.state).toBe("inactive");
  await settle();
  expect(onEnd).not.toHaveBeenCalled();
});

test.each(["refused", "missing"] as const)("rejects with a %s microphone", async (state) => {
  fakeMicrophone(state);
  const { recorders } = fakeMediaRecorder();

  await expect(startRecording({ maxSeconds: 180, onEnd: () => {} })).rejects.toThrow();
  expect(recorders).toEqual([]);
});

test("rejects without opening the microphone when no recording type is supported", async () => {
  const { getUserMedia } = fakeMicrophone("granted");
  fakeMediaRecorder([]);

  await expect(startRecording({ maxSeconds: 180, onEnd: () => {} })).rejects.toThrow();
  expect(getUserMedia).not.toHaveBeenCalled();
});

test("lets go of the microphone when the recorder cannot start", async () => {
  const { tracks } = fakeMicrophone("granted");
  fakeMediaRecorder();
  MediaRecorder.prototype.start = () => {
    throw new DOMException("no", "NotSupportedError");
  };

  await expect(startRecording({ maxSeconds: 180, onEnd: () => {} })).rejects.toThrow();
  expect(tracks[0]!.stop).toHaveBeenCalled();
});

test("keeps the screen on while it records, also when the lock comes late", async () => {
  const release = mock(async () => {});
  const lock = Promise.withResolvers<{ release: typeof release }>();
  const request = mock((_type: string) => lock.promise);
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });

  const { active, onEnd } = await record();
  expect(request.mock.calls).toEqual([["screen"]]);
  active.stop();
  await ended(onEnd);
  expect(release).not.toHaveBeenCalled();
  lock.resolve({ release });
  await settle();
  expect(release).toHaveBeenCalledTimes(1);
});

test("records also when the screen may not be kept on", async () => {
  const request = () => Promise.reject(new DOMException("low battery", "NotAllowedError"));
  Object.defineProperty(navigator, "wakeLock", { configurable: true, value: { request } });

  const { active, onEnd } = await record();
  active.stop();
  await ended(onEnd);
});
