// @vitest-environment happy-dom
import { afterEach, expect, mock, test } from "bun:test";
import { fakeMicrophone } from "../test-app";
import { requestMicrophone } from "./recorder";

afterEach(() => mock.restore());

test("lets go of the microphone as soon as it is granted", async () => {
  const { getUserMedia, stopTrack } = fakeMicrophone("granted");

  expect(await requestMicrophone()).toBe("granted");
  expect(getUserMedia.mock.calls).toEqual([[{ audio: true }]]);
  expect(stopTrack).toHaveBeenCalledTimes(1);
});

test.each(["refused", "missing"] as const)("reports a %s microphone as unavailable", async (state) => {
  fakeMicrophone(state);

  expect(await requestMicrophone()).toBe("unavailable");
});
