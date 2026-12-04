import type { BrowserAudioRecording } from "@/lib/client/browser-audio-recorder";

export const MAX_CLIENT_FILE_BYTES = 300 * 1024 * 1024;
export function localDateValue(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

export function formatRecordingDuration(durationMs: number | null) {
  const totalSeconds = Math.max(0, Math.floor((durationMs ?? 0) / 1_000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function browserRecordingError(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "AbortError") return null;
    if (
      error.name === "NotAllowedError"
      || error.name === "PermissionDeniedError"
      || error.name === "SecurityError"
    ) {
      return "没有获得麦克风权限。请在浏览器设置中允许访问后再试。";
    }
    if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError") {
      return "没有找到可用的麦克风，请连接设备后再试。";
    }
    if (error.name === "NotReadableError" || error.name === "TrackStartError") {
      return "麦克风暂时无法使用，可能正被其他应用占用。";
    }
    if (error.name === "NotSupportedError") {
      return "当前浏览器不支持直接录音，你仍可以上传已有录音。";
    }
  }
  return "录音没有完成。你可以重新尝试，或上传已有录音。";
}

function browserRecordingExtension(mimeType: string) {
  const normalized = mimeType.split(";", 1)[0]?.trim().toLowerCase();
  if (normalized === "audio/ogg") return "ogg";
  if (normalized === "audio/mp4") return "m4a";
  if (normalized === "audio/mpeg") return "mp3";
  if (normalized === "audio/wav" || normalized === "audio/x-wav") return "wav";
  return "webm";
}

export function browserRecordingFile(
  recording: BrowserAudioRecording,
  recordingDate: string
) {
  const extension = browserRecordingExtension(recording.blob.type);
  return new File(
    [recording.blob],
    `daily-reflection-${recordingDate}.${extension}`,
    { type: recording.blob.type || "audio/webm" }
  );
}

export function defaultOperationKey(adapter: "file_picker" | "browser_recorder") {
  const id = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `daily-reflection-${adapter}-${id}`;
}
