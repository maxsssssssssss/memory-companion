import { describe, expect, it } from "vitest";
import { dateCompanionProcessingError, dateCompanionUploadError } from "./date-companion-adapter";

describe("upload feedback", () => {
  it.each(["analysis failed", "Unknown processing error", "  ", undefined, "技术详情 secret_42".repeat(2000)])(
    "keeps untrusted diagnostics out of processing feedback %#", message => {
      const copy = dateCompanionProcessingError(message);
      expect(copy).toBe("录音已收到，但分析没有完成。可以重新读取结果，查看最新状态。");
      expect(dateCompanionUploadError(copy, "processing")).toBe(copy);
    }
  );

  it("preserves actionable transfer, chunk, network and local storage guidance", () => {
    expect(dateCompanionUploadError("pipeline_failed", "upload")).toBe("录音已收到，整理未完成。可以重新读取结果。");
    expect(dateCompanionUploadError("storage_failed", "upload")).toBe("录音暂时未能保存，请重新上传。");
    expect(dateCompanionUploadError("unsupported_audio_format", "upload")).toBe("不支持该音频格式。");
    expect(dateCompanionUploadError("toy_ingestion_disabled", "upload")).toContain("上传录音");
    expect(dateCompanionUploadError("chunked transcription incomplete: 5 chunk(s) failed", "processing")).toContain("未能完整转成文字");
    expect(dateCompanionUploadError("Failed to fetch", "read")).toContain("重新读取");
    expect(dateCompanionUploadError("Failed to fetch", "upload")).toContain("检查网络后重试");
    const cache = "本机保存失败，服务端结果仍保留，尚未清理：浏览器存储空间不足";
    expect(dateCompanionUploadError(cache, "cache")).toBe(cache);
    expect(dateCompanionUploadError(cache + " diagnostic", "cache")).not.toContain("diagnostic");
  });
});
