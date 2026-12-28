export type MicrophoneAccess = "granted" | "unavailable";

/** Asks for the microphone ahead of the first recording and lets go of it at once. */
export async function requestMicrophone(): Promise<MicrophoneAccess> {
  try {
    // On a plain HTTP page `mediaDevices` does not exist; that ends in `catch` too.
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    return "granted";
  } catch {
    return "unavailable";
  }
}
