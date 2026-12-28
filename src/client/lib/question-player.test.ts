// @vitest-environment happy-dom
import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { createQuestionPlayer } from "./question-player";

afterEach(() => mock.restore());

function fakePlayback(play: () => Promise<void> = async () => {}) {
  const played: { element: HTMLMediaElement; src: string }[] = [];
  spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
    played.push({ element: this, src: this.src });
    return play();
  });
  const pause = spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  return { played, pause };
}

test("unlocks and plays every question with the same element", async () => {
  const { played, pause } = fakePlayback();
  const player = createQuestionPlayer();

  player.unlock();
  expect(played).toHaveLength(1);
  expect(played[0]!.src).toStartWith("data:audio/wav;base64,");

  expect(await player.play("blob:one")).toBe(true);
  expect(await player.play("blob:two")).toBe(true);
  expect(played.slice(1).map(({ src }) => src)).toEqual(["blob:one", "blob:two"]);
  expect(new Set(played.map(({ element }) => element)).size).toBe(1);

  pause.mockClear();
  player.stop();
  expect(pause).toHaveBeenCalledTimes(1);
});

test("unlocks with a valid clip of pure silence", () => {
  const { played } = fakePlayback();
  createQuestionPlayer().unlock();

  const wav = Buffer.from(played[0]!.src.split(",")[1]!, "base64");
  expect(wav.toString("latin1", 0, 4)).toBe("RIFF");
  expect(wav.readUInt32LE(4)).toBe(wav.length - 8);
  expect(wav.toString("latin1", 8, 16)).toBe("WAVEfmt ");
  expect(wav.toString("latin1", 36, 40)).toBe("data");
  expect(wav.readUInt32LE(40)).toBe(wav.length - 44);
  // 8-bit samples are unsigned: 128 is silence.
  expect(wav.readUInt16LE(34)).toBe(8);
  expect(new Set(wav.subarray(44))).toEqual(new Set([128]));
});

test("reports a refusal of the browser without throwing", async () => {
  fakePlayback(() => Promise.reject(new DOMException("no", "NotAllowedError")));
  const player = createQuestionPlayer();

  player.unlock();
  expect(await player.play("blob:one")).toBe(false);
});

test("does not call a playback refused that was stopped or replaced", async () => {
  fakePlayback(() => Promise.reject(new DOMException("interrupted", "AbortError")));

  expect(await createQuestionPlayer().play("blob:one")).toBe(true);
});
