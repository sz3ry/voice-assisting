import { ProviderError } from "./providers/types";

/** Of our own data only a random id may be logged: names, texts, tokens and URLs may not. */
export function logError(error: unknown, interviewId?: string): void {
  const context = interviewId === undefined ? [] : [interviewId];
  if (!(error instanceof Error)) {
    console.error("UnknownError", ...context);
    return;
  }
  const details = error instanceof ProviderError ? [error.provider, error.code, error.status] : [];
  console.error(error.name, ...details, ...context, stackFrames(error));
}

// Error messages may carry patient text, so only the frames after the message are logged.
function stackFrames({ stack = "", message }: Error): string {
  const messageStart = stack.indexOf(message);
  if (messageStart < 0) return "";
  return stack
    .slice(messageStart + message.length)
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .join("\n");
}
