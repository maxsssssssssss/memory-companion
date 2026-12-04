import { render, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ReflectionCapture } from "./reflection-capture";

const state = vi.hoisted(() => ({
  session: { recordingRecoveryReady: true, recordingRecovery: null as null | { phase: string }, reflectionId: null as string | null, startNew: vi.fn() },
  router: { replace: vi.fn() }
}));
vi.mock("next/navigation", () => ({ useRouter: () => state.router }));
vi.mock("./reflection-app-shell", () => ({ useReflectionApp: () => state }));
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(state.session, { recordingRecoveryReady: true, recordingRecovery: null, reflectionId: null });
});

it.each(["record", "upload", "toy"])("opens the A %s control for the original capture bookmark", async method => {
  render(<ReflectionCapture query={`new=1&method=${method}&fromCard=c1`} />);
  await waitFor(() => expect(state.router.replace).toHaveBeenCalledExactlyOnceWith(`/reflection?fromCard=c1&capture=${method}`));
  expect(state.session.startNew).toHaveBeenCalledOnce();
});

it("awaits local recovery before resolving a new recording link and protects the draft", async () => {
  state.session.recordingRecoveryReady = false;
  const view = render(<ReflectionCapture query="new=1&method=record" />);
  expect(state.router.replace).not.toHaveBeenCalled();
  state.session.recordingRecoveryReady = true;
  state.session.recordingRecovery = { phase: "draft" };
  view.rerender(<ReflectionCapture query="new=1&method=record" />);
  await waitFor(() => expect(state.router.replace).toHaveBeenCalledExactlyOnceWith("/reflection?capture=resume"));
  expect(state.session.startNew).not.toHaveBeenCalled();
});

it("restores the pending session ID and source query on the old resume link", () => {
  state.session.reflectionId = "record/1";
  render(<ReflectionCapture query="resume=1&segment=s1" />);
  expect(state.router.replace).toHaveBeenCalledExactlyOnceWith("/reflection/sessions/record%2F1?segment=s1");
  expect(state.session.startNew).not.toHaveBeenCalled();
});
