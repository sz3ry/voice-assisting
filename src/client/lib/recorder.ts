/** "unavailable" lasts until the patient allows the microphone; "busy" may be over at the next try. */
export type MicrophoneAccess = "granted" | "unavailable" | "busy";
export type MicrophoneProblem = Exclude<MicrophoneAccess, "granted">;

/** Tells why the microphone did not open, from what `getUserMedia` or `startRecording` threw. */
export function microphoneProblem(error: unknown): MicrophoneProblem {
  // On a plain HTTP page `mediaDevices` does not exist.
  const missing = !navigator.mediaDevices?.getUserMedia || !recordingType();
  const refused = error instanceof DOMException && ["NotAllowedError", "SecurityError"].includes(error.name);
  return missing || refused ? "unavailable" : "busy";
}

/** Asks for the microphone ahead of the first recording and lets go of it at once. */
export async function requestMicrophone(): Promise<MicrophoneAccess> {
  // Being allowed to use the microphone would not help.
  if (!recordingType()) return "unavailable";
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    return "granted";
  } catch (error) {
    return microphoneProblem(error);
  }
}

/** The server accepts exactly these. */
const RECORDING_TYPES = ["audio/webm;codecs=opus", "audio/mp4"];
const BITS_PER_SECOND = 64_000;
const LIMIT_CHECK_MS = 250;

/** Nothing where the browser cannot record in any of the types. */
function recordingType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return RECORDING_TYPES.find((candidate) => MediaRecorder.isTypeSupported(candidate));
}

export type Recording = { audio: Blob; seconds: number };
export type ActiveRecording = { stop(): void; discard(): void };

/**
 * Rejects when the microphone is refused or the browser cannot record. `onEnd` runs once, whatever ended
 * the recording: `stop`, the limit, a microphone that was taken away or an error of the recorder, which may
 * leave an empty `audio`. It never runs after `discard`.
 */
export async function startRecording({
  maxSeconds,
  onEnd,
}: {
  maxSeconds: number;
  onEnd(recording: Recording): void;
}): Promise<ActiveRecording> {
  const type = recordingType();
  if (!type) throw new Error("No supported recording type");

  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  // An open microphone makes iOS play the next question quietly, so it never stays open between recordings.
  const closeMicrophone = () => {
    for (const track of stream.getTracks()) track.stop();
  };

  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: BITS_PER_SECOND });
    recorder.start();
  } catch (error) {
    closeMicrophone();
    throw error;
  }

  const startedAt = performance.now();
  const elapsed = () => (performance.now() - startedAt) / 1000;
  const letScreenSleep = keepScreenOn();
  const chunks: Blob[] = [];
  let seconds: number | null = null;
  let discarded = false;

  const end = () => {
    seconds ??= elapsed();
    // The browser stops the recorder itself when the microphone is taken away.
    if (recorder.state !== "inactive") recorder.stop();
  };
  const release = () => {
    clearInterval(limit);
    closeMicrophone();
    letScreenSleep();
  };
  // Phones slow timers down, so the time is measured and not counted in ticks.
  const limit = setInterval(() => {
    if (elapsed() >= maxSeconds) end();
  }, LIMIT_CHECK_MS);

  recorder.addEventListener("dataavailable", ({ data }) => chunks.push(data));
  recorder.addEventListener("error", end);
  for (const track of stream.getTracks()) track.addEventListener("ended", end);
  // Comes last, after the data, also when the recorder stopped by itself.
  recorder.addEventListener("stop", () => {
    if (discarded) return;
    release();
    onEnd({ audio: new Blob(chunks, { type: recorder.mimeType || type }), seconds: seconds ?? elapsed() });
  });

  return {
    stop: end,
    discard() {
      discarded = true;
      end();
      release();
    },
  };
}

/** Only a convenience: without it, or when the browser refuses, the recording goes on. */
function keepScreenOn(): () => void {
  const lock = navigator.wakeLock?.request("screen").catch(() => null);
  return () => {
    // `then`, because the lock may arrive only after the recording has ended.
    lock?.then((held) => held?.release()).catch(() => {});
  };
}
