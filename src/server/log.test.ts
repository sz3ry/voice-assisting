import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { logError } from "./log";
import { ProviderError } from "./providers/types";

let consoleError: ReturnType<typeof spyOn>;

beforeEach(() => {
  consoleError = spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
});

test("logs the name and stack frames, never the message", () => {
  logError(new TypeError("SECRET"));
  const logged = consoleError.mock.calls.flat().join(" ");
  expect(logged).toStartWith("TypeError");
  expect(logged).toContain("log.test.ts");
  expect(logged).not.toContain("SECRET");
});

test("adds the provider details of a ProviderError", () => {
  logError(new ProviderError("groq", "rate_limited", 429));
  expect(consoleError.mock.calls[0]!.slice(0, 4)).toEqual(["ProviderError", "groq", "rate_limited", 429]);
});

test("adds the interview id when there is one", () => {
  logError(new Error("SECRET"), "interview-id");
  expect(consoleError.mock.calls[0]!.slice(0, 2)).toEqual(["Error", "interview-id"]);
});

test("does not log a thrown value that is not an Error", () => {
  logError("SECRET");
  expect(consoleError.mock.calls).toEqual([["UnknownError"]]);
});
