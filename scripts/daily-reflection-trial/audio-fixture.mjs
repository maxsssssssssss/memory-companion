import { createHash } from "node:crypto";

export const sampleRate = 16_000;

export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function audioEnvelope(pcm) {
  const blockSize = sampleRate / 50;
  const values = [];
  for (let offset = 0; offset + blockSize * 2 <= pcm.length; offset += blockSize * 2) {
    let squared = 0;
    for (let i = offset; i < offset + blockSize * 2; i += 2) squared += pcm.readInt16LE(i) ** 2;
    values.push(Math.log1p(Math.sqrt(squared / blockSize)));
  }
  return values;
}
