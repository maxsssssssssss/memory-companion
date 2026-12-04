import type { ReactNode } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { DailyReflectionApiError } from "@/lib/client/daily-reflection-api";
import { ReflectionReadingSource } from "./reflection-reading-source";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client/daily-reflection-api", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/client/daily-reflection-api")>(),
  createDailyReflectionApi: () => ({ get })
}));
vi.mock("./reflection-j-dialog", () => ({
  ReflectionJDialog: ({ children, close }: { children: ReactNode; close(): void }) =>
    <div role="dialog"><button onClick={close}>关闭</button>{children}</div>
}));

const detail = {
  reflection: { id: "record" }, upload: { id: "audio" }, processingPlan: { uploadId: "audio" },
  segments: [{ id: "line", uploadId: "audio", text: "上午在东门集合。", speaker: "Speaker 1" }]
};
const source = { key: "quoted-line", segmentId: null, external: { reflectionId: "record", uploadId: "audio" } };

it("drops the open transcript on definitive absence and ignores an older successful reread", async () => {
  get.mockReset().mockResolvedValueOnce(detail);
  const close = vi.fn();
  render(<ReflectionReadingSource source={source} lines={[]} close={close} />);
  expect(await screen.findByText("上午在东门集合。")).toBeVisible();
  let release!: (response: typeof detail) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }))
    .mockRejectedValueOnce(new DailyReflectionApiError(404, "not_found"));
  fireEvent(document, new Event("visibilitychange"));
  fireEvent(document, new Event("visibilitychange"));
  expect(await screen.findByRole("alert")).toHaveTextContent("找不到这条来源复盘");
  await act(async () => release(detail));
  expect(screen.queryByText("上午在东门集合。")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "重新读取" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  expect(close).toHaveBeenCalledOnce();
});

it("allows a read-only retry after temporary failure and verifies the returned upload identity", async () => {
  get.mockReset().mockRejectedValueOnce(new DailyReflectionApiError(503, "temporary")).mockResolvedValueOnce(detail);
  const view = render(<ReflectionReadingSource source={source} lines={[]} close={vi.fn()} />);
  expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法读取");
  fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
  expect(await screen.findByText("上午在东门集合。")).toBeVisible();
  get.mockResolvedValueOnce(detail);
  view.rerender(<ReflectionReadingSource source={{ ...source, external: { reflectionId: "record", uploadId: "other" } }} lines={[]} close={vi.fn()} />);
  expect(screen.queryByText("上午在东门集合。")).not.toBeInTheDocument();
  expect(await screen.findByRole("alert")).toHaveTextContent("原始来源已不可用");
  expect(get).toHaveBeenCalledTimes(3);
});
