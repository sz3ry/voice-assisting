import { ProviderError } from "./providers/types";

export function logError(error: unknown): void {
  if (!(error instanceof Error)) {
    console.error("UnknownError");
    return;
  }
  const details = error instanceof ProviderError ? [error.provider, error.code, error.status] : [];
  console.error(error.name, ...details, stackFrames(error));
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
