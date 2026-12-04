import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { audioEnvelope, digest, sampleRate } from "./audio-fixture.mjs";

const ffmpeg = createRequire(import.meta.url)("ffmpeg-static");
const host = "127.0.0.1";
const maxRequestBytes = 30 * 1024 * 1024;
const blockSeconds = 1 / 50;

class FixtureInputError extends Error {}

async function body(request) {
  const buffers = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > maxRequestBytes) throw new FixtureInputError("fixture_request_too_large");
    buffers.push(chunk);
  }
  return Buffer.concat(buffers, length);
}

function respond(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}

function correlation(left, right, leftStart, rightStart, count) {
  let leftSum = 0, rightSum = 0, product = 0, leftSquare = 0, rightSquare = 0;
  for (let i = 0; i < count; i++) {
    const l = left[leftStart + i], r = right[rightStart + i];
    leftSum += l;
    rightSum += r;
    product += l * r;
    leftSquare += l * l;
    rightSquare += r * r;
  }
  const leftVariance = leftSquare - leftSum * leftSum / count;
  const rightVariance = rightSquare - rightSum * rightSum / count;
  if (leftVariance <= 0 || rightVariance <= 0) return 0;
  return (product - leftSum * rightSum / count) / Math.sqrt(leftVariance * rightVariance);
}

function recordedSegments(bytes, rawSolo) {
  // Browser input is recorded normally and re-encoded by MediaRecorder. A
  // hashed equality check would reject it. Decode and match the known speech
  // envelope, then adjust the source timeline by the measured initial offset.
  const decoded = spawnSync(ffmpeg, ["-nostdin", "-hide_banner", "-v", "error",
    "-protocol_whitelist", "pipe", "-f", "webm", "-i", "pipe:0", "-t", "60", "-map", "0:a:0",
    "-ac", "1", "-ar", String(sampleRate), "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1"], {
    input: bytes, maxBuffer: 4 * 1024 * 1024, timeout: 10_000, windowsHide: true
  });
  if (decoded.status !== 0 || !decoded.stdout.length) throw new FixtureInputError("unknown_audio_fixture");
  const actual = audioEnvelope(decoded.stdout);
  const expected = rawSolo.microphoneEnvelope;
  let best = { score: -1, shift: 0 };
  for (let shift = -60; shift <= 60; shift++) {
    const fromActual = Math.max(0, shift);
    const fromExpected = Math.max(0, -shift);
    const overlap = Math.min(actual.length - fromActual, expected.length - fromExpected);
    if (overlap < 210) continue;
    const score = correlation(actual, expected, fromActual, fromExpected, overlap);
    if (score > best.score) best = { score, shift };
  }
  const seconds = decoded.stdout.length / (sampleRate * 2);
  if (best.score < 0.68 || seconds > rawSolo.seconds + 0.6) throw new FixtureInputError("unknown_audio_fixture");
  const shift = best.shift * blockSeconds;
  return rawSolo.segments.map((line) => ({ ...line, start: line.start + shift, end: line.end + shift }))
    .filter((line) => line.start >= 0 && line.end <= seconds);
}

function transcript(lines) {
  if (!lines.length) throw new FixtureInputError("no_complete_fixture_utterance");
  return {
    text: lines.map((line) => line.text).join("\n"),
    segments: lines.map(({ text, speaker, start, end }) => ({ text, speaker, start, end }))
  };
}

function inputText(payload) {
  const message = payload.input?.find((line) => line.role === "user");
  if (typeof message?.content !== "string") throw new FixtureInputError("missing_provider_input");
  return message.content;
}

function candidateData(userText, utterances) {
  const rows = Array.from(userText.matchAll(/^\[([^\]]+)\] [\d.]+-[\d.]+s: (.+)$/gmu));
  if (!rows.length || rows.some((row) => !utterances.has(row[2]))) throw new FixtureInputError("unexpected_transcript_input");
  return { items: rows.flatMap(([, evidenceId, text], index) => {
    const line = utterances.get(text);
    return line.title ? [{ candidateKind: line.kind, proposedText: text, evidenceIds: [evidenceId],
      confidence: Math.max(0.51, 0.97 - index * 0.012), caution: "虚构验收材料" }] : [];
  }) };
}

function organizerData(userText, jsonStart, utterances) {
  const { candidates } = JSON.parse(userText.slice(jsonStart));
  if (!Array.isArray(candidates) || !candidates.length) throw new FixtureInputError("missing_organizer_candidates");
  return { items: candidates.map((candidate) => {
    const line = utterances.get(candidate.text);
    if (!line?.title || candidate.kind !== line.kind || typeof candidate.id !== "string") {
      throw new FixtureInputError("unexpected_organizer_input");
    }
    return { cardKind: line.kind, proposedTitle: line.title, proposedText: line.text,
      sourceCandidateIds: [candidate.id], clusterTitle: "现场安排", confidence: candidate.confidence,
      importance: candidate.confidence, durability: 0.6, novelty: 0.45, epistemicStatus: "reported_event", riskFlags: [] };
  }) };
}

export async function startProvider(manifest, { acceptance }) {
  const token = randomUUID();
  const byHash = new Map(Object.values(manifest.samples).map((sample) => [sample.sha256, sample]));
  const utterances = new Map(Object.values(manifest.samples).flatMap((sample) => sample.segments)
    .map((line) => [line.text, line]));
  const stats = { uploads: 0, matchedAudio: [], candidates: 0, organizers: 0,
    dedicatedFailures: 0, rejectedRequests: 0, heldRequests: 0 };
  let nextExtraction = "normal";
  let releaseHeld = null;
  const server = createServer(async (req, res) => {
    if (req.headers.authorization !== `Bearer ${token}`) { respond(res, 401, { error: "local_fixture_auth" }); return; }
    try {
      const path = req.url;
      if (acceptance && path === "/control/status" && req.method === "GET") {
        respond(res, 200, { ...stats, nextExtraction });
        return;
      }
      if (acceptance && path === "/control/extraction" && req.method === "POST") {
        const { next } = JSON.parse(await body(req));
        if (!["normal", "fail", "empty", "hold"].includes(next)) throw new FixtureInputError("invalid_control_mode");
        if (releaseHeld && next !== "normal") throw new FixtureInputError("release_held_extraction_first");
        if (next === "normal") releaseHeld?.();
        nextExtraction = next;
        respond(res, 200, { nextExtraction });
        return;
      }
      if (req.method !== "POST") { respond(res, 404, { error: "unknown_fixture_endpoint" }); return; }
      if (path === "/v1/audio/transcriptions") {
        stats.uploads++;
        const form = await new Request(`http://${host}${path}`, { method: "POST",
          headers: { "content-type": req.headers["content-type"] }, body: await body(req) }).formData();
        const audio = form.get("file");
        if (!(audio instanceof File) || form.get("response_format") !== "diarized_json") {
          throw new FixtureInputError("invalid_transcription_input");
        }
        const bytes = Buffer.from(await audio.arrayBuffer());
        const sample = byHash.get(digest(bytes));
        const lines = sample?.segments ?? (audio.type.startsWith("audio/webm")
          ? recordedSegments(bytes, manifest.samples.solo) : []);
        const result = transcript(lines);
        stats.matchedAudio.push({ kind: sample ? "synthetic_upload" : "browser_recorded_synthetic_speech",
          bytes: bytes.length, segmentCount: lines.length, lastSegmentEnd: lines.at(-1).end });
        if (stats.matchedAudio.length > 50) stats.matchedAudio.shift();
        respond(res, 200, result);
        return;
      }
      if (path !== "/v1/responses") { respond(res, 404, { error: "unknown_fixture_endpoint" }); return; }
      const userText = inputText(JSON.parse(await body(req)));
      const jsonStart = userText.indexOf('{"candidates":');
      let data;
      if (jsonStart >= 0) {
        stats.organizers++;
        data = organizerData(userText, jsonStart, utterances);
      } else {
        stats.candidates++;
        data = candidateData(userText, utterances);
        const condition = nextExtraction;
        nextExtraction = "normal";
        if (condition === "fail") {
          stats.dedicatedFailures++;
          respond(res, 503, { error: { message: "controlled trial provider outage" } });
          return;
        }
        if (condition === "empty") data = { items: [] };
        if (condition === "hold") {
          stats.heldRequests++;
          await new Promise((resolve) => {
            const timeout = setTimeout(() => finish(), 45_000);
            function finish() {
              clearTimeout(timeout);
              res.off("close", finish);
              if (releaseHeld === finish) releaseHeld = null;
              resolve();
            }
            res.once("close", finish);
            releaseHeld = finish;
          });
          stats.heldRequests--;
        }
      }
      respond(res, 200, { id: "resp_local_reflection_trial", object: "response", status: "completed",
        output: [{ id: "msg_local_reflection_trial", type: "message", role: "assistant", status: "completed",
          content: [{ type: "output_text", text: JSON.stringify(data), annotations: [] }] }] });
    } catch (error) {
      stats.rejectedRequests++;
      const code = error instanceof FixtureInputError ? error.message : "fixture_contract_mismatch";
      console.error(`[daily-reflection-trial-provider] ${code}`);
      respond(res, error instanceof FixtureInputError ? 422 : 500, { error: { message: code } });
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  return { server, origin: `http://${host}:${server.address().port}`, token };
}
