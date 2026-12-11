import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LearningMaterial } from "@/lib/domain/learning";
import { LearningApiError, learningPdfResponse } from "@/lib/client/learning-api";
import LearningPdfViewer from "./learning-pdf-viewer";

vi.mock("@/lib/client/learning-api", async (original) => ({
  ...await original<typeof import("@/lib/client/learning-api")>(), learningPdfResponse: vi.fn(),
}));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    destroy: vi.fn(),
    promise: Promise.resolve({
      getPage: async () => ({
        getViewport: () => ({ width: 200, height: 100 }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
      }),
    }),
  }),
}));

const material: LearningMaterial = {
  id: "first", kind: "pdf", title: "合成 PDF", filename: "第一份.pdf", selected: false, byteLength: 5, createdAt: "",
  pdf: { sha256: "original", pageCount: 1, pages: [], originalVersion: 1, parsing: "not_parsed" },
};
const bytes = () => new Response("bytes", { headers: { "x-content-sha256": "original" } });
const viewer = (item: LearningMaterial) =>
  <LearningPdfViewer key={item.id} pageId="page" material={item} initialPage={1} onPaperPage={() => {}} />;
const hint = "正在打开原件…";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.mocked(learningPdfResponse).mockReset().mockImplementation(async () => bytes());
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("opens a fast original without a hint, then cancels a slow original's notice and its late response on switch", async () => {
  let finish!: (response: Response) => void;
  vi.mocked(learningPdfResponse).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const ui = render(viewer(material));
  expect(screen.queryByText(hint)).toBeNull();
  const signal = vi.mocked(learningPdfResponse).mock.calls[0][2];
  expect(await screen.findByText(hint)).toBeVisible();
  ui.rerender(viewer({ ...material, id: "second", filename: "第二份.pdf" }));
  expect(signal?.aborted).toBe(true);
  expect(screen.queryByText(hint)).toBeNull();
  await waitFor(() => expect(screen.getByRole("img", { name: /第二份/ })).toBeVisible());
  await act(async () => { finish(bytes()); });
  expect(screen.queryByText(hint)).toBeNull();
  expect(vi.mocked(learningPdfResponse).mock.calls.filter(([, id]) => id === "first")).toHaveLength(1);
  expect(screen.queryByRole("img", { name: /第一份/ })).toBeNull();
});

it("retries a failed authorized read in place and removes the slow hint once the physical page is painted", async () => {
  vi.mocked(learningPdfResponse).mockRejectedValueOnce(new LearningApiError(503, "learning_storage_unavailable"));
  render(viewer(material));
  const retry = await screen.findByRole("button", { name: "重新读取原件" });
  let finish!: (value: Response) => void;
  vi.mocked(learningPdfResponse).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(retry);
  expect(screen.queryByText(hint)).toBeNull();
  expect(await screen.findByText(hint)).toBeVisible();
  expect(screen.getAllByRole("status")).toHaveLength(1);
  await act(async () => { finish(bytes()); });
  await waitFor(() => expect(screen.getByRole("img", { name: /第一份/ })).toBeVisible());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByText(hint)).toBeNull();
  expect(vi.mocked(learningPdfResponse).mock.calls.map(call => Boolean(call[3]))).toEqual([false, false, true]);
});
