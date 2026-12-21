"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type PointerEvent, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { isSupportedAudioUpload } from "@/lib/audio/compat";
import { BrowserAudioRecorder, type BrowserAudioRecorderSnapshot } from "@/lib/client/browser-audio-recorder";
import type { DailyReflectionSessionValue, DailyReflectionUploadSource } from "@/lib/client/daily-reflection-session";
import type { DailyReflectionHistoryItem } from "@/lib/domain/daily-reflection-api";

import { ToyAudioSync } from "./daily-reflection-toy-sync";
import { useReflectionApp } from "./reflection-app-shell";
import {
  browserRecordingError, browserRecordingFile, defaultOperationKey, formatRecordingDuration,
  localDateValue, MAX_CLIENT_FILE_BYTES
} from "./reflection-capture-utils";
import { consumeCaptureContextIntent } from "./reflection-capture-intent";
import { reflectionHistoryIdentity, reflectionHistoryLabel } from "./reflection-history-display";
import { ReflectionJDialog } from "./reflection-j-dialog";
import { ReflectionJDate } from "./reflection-j-date";
import { ReflectionJGlass } from "./reflection-j-glass";
import { REFLECTION_ROUTES, reflectionSessionPath } from "./reflection-product";
import { ReflectionRecordingRecovery } from "./reflection-recording-recovery";
import look from "./cards-a/card-look.module.css";
import flows from "./reflection-j-flow.module.css";
import styles from "./reflection-today-j.module.css";

type Source = DailyReflectionUploadSource;
type Capture = "record" | "upload" | "toy" | "resume" | "continue";
type Panel = "source" | "upload" | "toy" | "review" | "recovery" | "delete" | "rerecord";

const SOURCES = {
  user_reflection: { label: "我自己的复盘", description: "独自讲述或梳理想法" },
  direct_conversation: { label: "我和其他人的真实交流", description: "自己参与的对话" }
} satisfies Record<Source, { label: string; description: string }>;
const EMPTY_RECORDER: BrowserAudioRecorderSnapshot = {
  state: "idle", durationHint: "none", clientReportedDurationMs: null, recording: null
};
const ICONS = {
  upload: "M12 16V3m-5 5 5-5 5 5M3 15v5a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-5",
  toy: "M6 4c-1-1-3-1-4 .2-1.3 1.4-.9 3.4.4 4.5a8.6 8.6 0 1 0 19.2 0c1.3-1.1 1.7-3.1.4-4.5-1-1.2-3-1.2-4-.2a10.2 10.2 0 0 0-12 0ZM8 11h.01m8 0h.01m-5 3h2m-1 0v2",
  arrow: "M3 12h16m-6-5 6 5-6 5"
};

function Icon({ name }: Readonly<{ name: keyof typeof ICONS }>) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={ICONS[name]} />
  </svg>;
}

function TodayRecord({ item, disabled }: Readonly<{ item: DailyReflectionHistoryItem; disabled: boolean }>) {
  const { caption, date, source } = reflectionHistoryIdentity(item);
  const label = reflectionHistoryLabel(item, "整理完成，待确认");
  const tone = item.status === "failed" || item.status === "admission_failed" || label === "录音保存失败" ? "warning"
    : item.status === "completed" || item.status === "cancelled" ? "quiet" : "working";

  return <li>
    <Link aria-disabled={disabled || undefined} className={styles.recordLink} href={reflectionSessionPath(item.id)}
      onClick={(event) => { if (disabled) event.preventDefault(); }} tabIndex={disabled ? -1 : undefined}>
      <span className={styles.recordBody}>
        <strong className={styles.recordTitle}>{caption}</strong>
        <span className={styles.recordMeta}>
          {date && <time dateTime={date}>{date}</time>}
          {source && <span>{source}</span>}
          <span className={styles.recordState} data-tone={tone}>{label}</span>
        </span>
      </span>
      <span className={styles.recordArrow}><Icon name="arrow" /></span>
    </Link>
  </li>;
}

function TodayRecords({ history, historyState, refreshHistory, disabled }: Readonly<
  Pick<DailyReflectionSessionValue, "history" | "historyState" | "refreshHistory"> & { disabled: boolean }
>) {
  const processing = history.filter((item) => item.uploadState === "still_persisting"
    || item.status === "transcribing" || item.status === "extracting"
    || item.status === "confirmation_ready" || item.status === "admitting");
  const processingIds = new Set(processing.map((item) => item.id));
  const continuing = [...processing, ...history.filter((item) => !processingIds.has(item.id)
    && item.status !== "completed" && item.status !== "cancelled")];
  const recent = history.filter((item) => item.status === "completed" || item.status === "cancelled");
  const loading = historyState === "idle" || historyState === "loading";

  return <aside aria-label="复盘记录" className={styles.records}>
    {continuing.length > 0 && <section aria-labelledby="today-continue-heading" className={styles.continueSection}>
      <h2 className={styles.recordsTitle} id="today-continue-heading">继续复盘</h2>
      <ul className={styles.recordList}>
        {continuing.slice(0, 3).map((item) => <TodayRecord disabled={disabled} item={item} key={item.id} />)}
      </ul>
    </section>}
    <section aria-labelledby="today-recent-heading" className={styles.recentSection}>
      <div className={styles.recordsHeader}>
        <h2 className={styles.recordsTitle} id="today-recent-heading">最近复盘</h2>
        <Link
          aria-disabled={disabled || undefined}
          className={styles.allRecords}
          href="/reflection/sessions"
          onClick={(event) => { if (disabled) event.preventDefault(); }}
          tabIndex={disabled ? -1 : undefined}
        >查看最近记录 <Icon name="arrow" /></Link>
      </div>
      {historyState === "error" && <div className={styles.historyNotice}>
        <p role="alert">暂时无法读取最近复盘。</p>
        <button disabled={disabled} onClick={() => void refreshHistory()} type="button">重新读取</button>
      </div>}
      {loading && <p className={styles.historyNotice} role="status">正在读取最近复盘…</p>}
      {recent.length > 0 && <ul className={styles.recordList}>
        {recent.slice(0, 3).map((item) => <TodayRecord disabled={disabled} item={item} key={item.id} />)}
      </ul>}
      {historyState === "ready" && recent.length === 0 && <p className={styles.historyNotice}>
        {continuing.length ? "暂无已结束的复盘" : "还没有复盘记录"}
      </p>}
    </section>
  </aside>;
}

function SourceOptions({ value, onChange, showDescription = false }: Readonly<{
  value: Source | null;
  onChange(value: Source): void;
  showDescription?: boolean;
}>) {
  const base = useId();
  return <fieldset aria-label={showDescription ? "录音来源" : undefined} className={flows.sources}>
    {!showDescription && <legend>这段录音来自哪里？</legend>}
    {(Object.keys(SOURCES) as Source[]).map(source => (
      <label className={showDescription ? flows.sourceOption : undefined} key={source}>
        <input
          aria-describedby={showDescription ? `${base}-${source}-description` : undefined}
          aria-labelledby={`${base}-${source}`}
          checked={value === source}
          name={base}
          onChange={() => onChange(source)}
          type="radio"
          value={source}
        />
        <span className={flows.sourceText}>
          <span id={`${base}-${source}`}>{SOURCES[source].label}</span>
          {showDescription && <small id={`${base}-${source}-description`}>{SOURCES[source].description}</small>}
        </span>
      </label>
    ))}
  </fieldset>;
}

export function ReflectionTodayJ({
  dateKey, initialCapture
}: Readonly<{ dateKey: string; initialCapture?: Capture | null }>) {
  const router = useRouter();
  const { session, browserRecordingEnabled, toySyncEnabled, resultArrival } = useReflectionApp();
  const { preserveRecording, recordingRecoveryReady } = session;
  const accountId = session.auth.status === "authenticated" ? session.auth.user.id : null;
  const recovery = session.recordingRecovery?.phase !== "saved" ? session.recordingRecovery : null;
  const [panel, setPanel] = useState<Panel | null>(null);
  const [browserDate, setBrowserDate] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const [captureSource, setCaptureSource] = useState<Source | null>(null);
  const [snapshot, setSnapshot] = useState(EMPTY_RECORDER);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [capturePaused, setCapturePaused] = useState(false);
  const [recorderError, setRecorderError] = useState<string | null>(null);
  const [unsupportedRecorder, setUnsupportedRecorder] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadDate, setUploadDate] = useState("");
  const [uploadSource, setUploadSource] = useState<Source | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [discarding, setDiscarding] = useState(false);
  const [following, setFollowing] = useState<{ operationKey: string; recordingDate: string } | null>(null);
  const [toyAttempt, setToyAttempt] = useState<{ previousId: string | null } | null>(null);
  const [capturePrompt, setCapturePrompt] = useState<string | null>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const cancelWait = useRef<HTMLButtonElement>(null);
  const returnFromSubmission = useRef<HTMLButtonElement>(null);
  const requestedSession = useRef<string | null>(null);
  const recorder = useRef<BrowserAudioRecorder | null>(null);
  const mediaGeneration = useRef(0);
  const startedWith = useRef<{ source: Source; date: string; operationKey: string } | null>(null);
  const previousState = useRef(EMPTY_RECORDER.state);
  const uploadKey = useRef<string | null>(null);
  const sending = useRef<string | null>(null);
  const consumedCapture = useRef<Capture | null>(null);
  const pointerFrame = useRef(0);
  const fileId = useId();

  const recording = snapshot.state === "recording" && stream !== null;
  const waiting = snapshot.state === "starting" || (snapshot.state === "recording" && !stream);
  const stopping = snapshot.state === "stopping" || snapshot.state === "ready";
  const recordingDate = browserDate ?? dateKey;
  const candidateFile = recovery?.file;
  const submitted = following && session.recordingRecovery?.operationKey === following.operationKey
    ? session.recordingRecovery : null;
  const acceptedId = submitted?.phase === "saved" ? submitted.reflectionId : null;
  const submitting = Boolean(following);

  useEffect(() => {
    const refresh = () => { setBrowserDate(localDateValue()); setHidden(document.hidden); };
    refresh();
    const interval = window.setInterval(refresh, 30_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(interval);
      window.cancelAnimationFrame(pointerFrame.current);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    if (!browserRecordingEnabled || !accountId) return;
    const controller = new BrowserAudioRecorder({
      onRecordingStarted(activeStream) {
        setCapturePaused(false);
        setStream(activeStream);
      },
      onNativePauseChange: setCapturePaused,
      onSnapshot(next) {
        if (next.state === "disposed") return;
        if (previousState.current === "recording" && next.state === "idle" && startedWith.current) {
          startedWith.current = null;
          setRecorderError("录音中断了，请重新录制或上传已有录音。");
          setPanel("source");
        }
        previousState.current = next.state;
        setSnapshot(next);
        if (next.state !== "recording") setStream(null);
      }
    });
    recorder.current = controller;
    const leavePage = () => {
      ++mediaGeneration.current;
      startedWith.current = null;
      controller.cancel();
    };
    window.addEventListener("pagehide", leavePage);
    return () => {
      window.removeEventListener("pagehide", leavePage);
      ++mediaGeneration.current;
      recorder.current = null;
      startedWith.current = null;
      previousState.current = "idle";
      controller.dispose();
    };
  }, [accountId, browserRecordingEnabled]);

  useEffect(() => {
    if (!recording || hidden) return;
    const update = () => {
      if (recorder.current) setSnapshot(recorder.current.getSnapshot());
    };
    update();
    const interval = window.setInterval(update, 250);
    return () => window.clearInterval(interval);
  }, [hidden, recording]);

  useEffect(() => {
    if (!candidateFile || typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(candidateFile);
    setDownloadUrl(url);
    return () => { URL.revokeObjectURL(url); setDownloadUrl(null); };
  }, [candidateFile]);

  const focusPrimary = useCallback(() => primary.current?.focus({ preventScroll: true }), []);

  useLayoutEffect(() => {
    if (waiting) cancelWait.current?.focus();
    else if (document.activeElement === document.body) {
      if (recording) focusPrimary();
      else if (submitting) returnFromSubmission.current?.focus({ preventScroll: true });
    }
  }, [focusPrimary, recording, submitting, waiting]);

  useEffect(() => {
    if (acceptedId && requestedSession.current !== acceptedId) {
      requestedSession.current = acceptedId;
      resultArrival.current = acceptedId;
      // The old route can remain visible until the new one commits.
      router.push(reflectionSessionPath(acceptedId), { scroll: false });
      return;
    }
    if (submitted && session.operation === "idle"
      && (submitted.phase === "interrupted" || (submitted.phase === "draft" && submitted.errorMessage))) {
      setFollowing(null);
      setPanel(submitted.phase === "draft" ? "review" : "recovery");
    }
  }, [acceptedId, resultArrival, router, session.operation, submitted]);

  useEffect(() => {
    if (!initialCapture) { consumedCapture.current = null; setCapturePrompt(null); return; }
    if (!recordingRecoveryReady || consumedCapture.current === initialCapture) return;
    consumedCapture.current = initialCapture;
    setCapturePrompt(initialCapture === "continue" && accountId ? consumeCaptureContextIntent(accountId) : null);
    if (recovery) setPanel(recovery.phase === "draft" ? "review" : "recovery");
    else if (initialCapture === "record" && browserRecordingEnabled) setPanel("source");
    else if (initialCapture === "upload") setPanel("upload");
    else if (initialCapture === "toy" && toySyncEnabled) setPanel("toy");
  }, [accountId, browserRecordingEnabled, initialCapture, recordingRecoveryReady, recovery, toySyncEnabled]);

  useEffect(() => {
    if (recovery || (panel !== "delete" && panel !== "rerecord")) return;
    setPanel(panel === "rerecord" && browserRecordingEnabled ? "source" : null);
    setNotice("本地录音已删除。");
  }, [browserRecordingEnabled, panel, recovery]);

  const cancelCapture = () => {
    ++mediaGeneration.current;
    startedWith.current = null;
    recorder.current?.cancel();
    setRecorderError(null);
    setNotice(waiting ? "已取消麦克风等待。" : "已取消本次录音。");
    requestAnimationFrame(focusPrimary);
  };

  const startCapture = async () => {
    if (!captureSource || !recorder.current || recorder.current.getSnapshot().state !== "idle" || recovery) return;
    const controller = recorder.current;
    const generation = ++mediaGeneration.current;
    startedWith.current = { source: captureSource, date: localDateValue(), operationKey: defaultOperationKey("browser_recorder") };
    setPanel(null);
    setRecorderError(null);
    setNotice("");
    try {
      await controller.start();
    } catch (error) {
      if (mediaGeneration.current !== generation) return;
      startedWith.current = null;
      const message = browserRecordingError(error);
      if (!message) return;
      setRecorderError(message);
      setUnsupportedRecorder(error instanceof DOMException && error.name === "NotSupportedError");
      setPanel("source");
    }
  };

  const stopCapture = async () => {
    const controller = recorder.current;
    const input = startedWith.current;
    if (!controller || !input || controller.getSnapshot().state !== "recording" || !stream) return;
    const generation = mediaGeneration.current;
    try {
      const recording = await controller.stop();
      if (mediaGeneration.current !== generation) return;
      if (!recording.blob.size) throw new Error("empty_recording");
      const backup = preserveRecording({
        file: browserRecordingFile(recording, input.date),
        sourceOrigin: input.source,
        recordingDate: input.date,
        clientReportedDurationMs: recording.clientReportedDurationMs || undefined,
        operationKey: input.operationKey,
        inputAdapter: "browser_recorder"
      });
      startedWith.current = null;
      controller.cancel();
      setPanel("review");
      await backup;
    } catch (error) {
      if (mediaGeneration.current !== generation) return;
      startedWith.current = null;
      controller.cancel();
      setRecorderError(browserRecordingError(error));
      setPanel("source");
    }
  };

  const openCapture = (next: Panel) => {
    if (!recordingRecoveryReady || waiting || recording || stopping || following) return;
    setPanel(recovery ? recovery.phase === "draft" ? "review" : "recovery" : next);
  };

  const closePanel = () => {
    if (discarding) return;
    setPanel(panel === "delete" || panel === "rerecord" ? "review" : null);
  };

  const continueRecordingUpload = async () => {
    if (!recovery?.sourceOrigin || sending.current) return;
    const { operationKey } = recovery;
    sending.current = operationKey;
    requestedSession.current = null;
    setFollowing({ operationKey, recordingDate: recovery.recordingDate });
    setPanel(null);
    try {
      await session.retryRecordingUpload();
    } finally {
      if (sending.current === operationKey) sending.current = null;
    }
  };

  const chooseFile = (file: File | null) => {
    if (!file) return;
    uploadKey.current = null;
    const error = file.size <= 0 ? "录音没有内容，请重新选择。"
      : file.size > MAX_CLIENT_FILE_BYTES ? "文件超过 300 MB，请选择较小的录音。"
        : !isSupportedAudioUpload(file) ? "暂不支持这种录音格式，请重新选择。" : null;
    setUploadError(error);
    setUploadFile(error ? null : file);
  };

  const submitFile = async () => {
    const date = uploadDate || recordingDate;
    if (!uploadFile || !uploadSource || !date || recovery || sending.current) return;
    const operationKey = uploadKey.current ?? defaultOperationKey("file_picker");
    uploadKey.current = operationKey;
    sending.current = operationKey;
    requestedSession.current = null;
    setFollowing({ operationKey, recordingDate: date });
    setPanel(null);
    try {
      await session.upload(uploadFile, uploadSource, date, { operationKey, inputAdapter: "file_picker" });
    } finally {
      if (sending.current === operationKey) sending.current = null;
    }
  };

  function moveLight(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType === "touch" || !matchMedia("(hover: hover) and (pointer: fine)").matches
      || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const disc = event.currentTarget.querySelector(`.${styles.glassDisc}`);
    const light = event.currentTarget.querySelector<HTMLElement>("[data-glass-pointer-light]");
    if (!disc || !light) return;
    const { left, top, width, height } = disc.getBoundingClientRect();
    const x = Math.max(-1, Math.min(1, (event.clientX - left) / width * 2 - 1));
    const y = Math.max(-1, Math.min(1, (event.clientY - top) / height * 2 - 1));
    cancelAnimationFrame(pointerFrame.current);
    pointerFrame.current = requestAnimationFrame(() => { light.style.transform = `translate(${x * 5}px, ${y * 4}px)`; });
  }

  function resetLight(event: PointerEvent<HTMLButtonElement>) {
    cancelAnimationFrame(pointerFrame.current);
    event.currentTarget.querySelector<HTMLElement>("[data-glass-pointer-light]")?.style.removeProperty("transform");
  }

  const uploading = recovery?.phase === "uploading" || session.operation === "uploading";
  const sendingVisible = submitting && !acceptedId
    && (uploading || submitted?.phase === "checking" || !submitted || submitted.phase === "draft");
  const toyReflectionId = toyAttempt && session.reflectionId !== toyAttempt.previousId
    ? session.reflectionId : null;
  const primaryLabel = following ? acceptedId ? "正在读取这次复盘" : sendingVisible ? "正在提交录音" : "接收结果待核对"
    : waiting ? "等待麦克风权限"
      : recording ? "结束录音"
        : stopping ? "正在结束录音"
          : panel === "review" && recovery ? "本地录音"
            : recovery ? recovery.phase === "draft" ? "查看待整理录音" : "查看录音保存进度"
              : browserRecordingEnabled ? "开始讲述" : "上传录音";
  const elapsed = formatRecordingDuration(snapshot.clientReportedDurationMs);
  const allowCapture = !waiting && !recording && !stopping && !following;
  const idleGlass = browserRecordingEnabled && allowCapture && !recovery && !panel && !hidden
    && recordingRecoveryReady && session.historyState === "ready" && session.operation === "idle";
  const showUploadGlyph = !browserRecordingEnabled && allowCapture;
  const panelTitles: Record<Panel, string> = {
    source: recorderError ? "无法开始录音" : "选择录音来源",
    upload: "上传录音",
    toy: "玩偶导入",
    review: "确认这段录音",
    recovery: "继续这次复盘",
    delete: "删除本地录音？",
    rerecord: "重新录制这段录音？"
  };
  return <main
    aria-labelledby="today-heading"
    className={`${styles.today} ${styles.workspace} ${look.look}`}
    data-hidden={hidden}
    data-phase={following ? "organizing" : recording ? "recording" : waiting || stopping ? "preparing" : "idle"}
    id="today"
    onKeyDown={(event) => {
      if (waiting && event.key === "Escape") {
        event.preventDefault();
        cancelCapture();
      }
    }}
    tabIndex={-1}
  >
    <div className={styles.workspaceInner}>
    <header className={styles.workspaceHeader}>
      <h1 id="today-heading">今天</h1>
      <ReflectionJDate dateKey={recordingDate} />
    </header>
    <div className={styles.workspaceColumns}>
    <section aria-labelledby="today-capture-heading" className={styles.captureSheet}>
      <div className={styles.captureIntro}>
        <h2 id="today-capture-heading">开始一段复盘</h2>
        {capturePrompt && <p aria-label="继续思考的提示">继续想：{capturePrompt}</p>}
        {recovery && !following && <p>有一段录音待处理，可以继续查看。</p>}
      </div>
      <div className={`${styles.primary} ${styles.capturePrimary}`}>
        <h3 className={styles.captureActionHeading}>
        <button
          className={styles.glassButton}
          disabled={!recordingRecoveryReady || waiting || stopping || Boolean(following)}
          id="reflection-j-record"
          onClick={() => { if (recording) void stopCapture(); else openCapture(browserRecordingEnabled ? "source" : "upload"); }}
          onKeyDown={(event) => {
            if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
          }}
          onPointerCancel={resetLight}
          onPointerLeave={resetLight}
          onPointerMove={moveLight}
          ref={primary}
          type="button"
        >
          <span className={styles.glassStage} data-record-glass={idleGlass ? "idle" : undefined} data-upload={showUploadGlyph || undefined}>
            <ReflectionJGlass activeStream={recording && !hidden && !capturePaused ? stream : null}
              processing={sendingVisible || Boolean(acceptedId)} taskState={submitting} />
            {showUploadGlyph && <span className={styles.glassUpload}><Icon name="upload" /></span>}
          </span>
          <span className={styles.primaryLabel}>{primaryLabel}</span>
        </button>
        </h3>
      </div>
      <div className={styles.support}>
        {following ? <div>
          <div className={styles.submissionDate} data-reflection-submission-date><ReflectionJDate dateKey={following.recordingDate} /></div>
          <p className={styles.processingMessage} role="status">{acceptedId ? "录音已接收。" : sendingVisible ? "等待接收确认" : "尚未确认是否收到录音"}</p>
          <div className={styles.processingActions}>
            {!sendingVisible && !acceptedId && <button className={styles.resultLink} onClick={() => void session.retryRecordingUpload()} type="button">核对接收结果</button>}
            <button className={styles.resultLink} ref={returnFromSubmission} onClick={() => {
              if (requestedSession.current) {
                resultArrival.current = null;
                router.replace(REFLECTION_ROUTES.home, { scroll: false });
              }
              requestedSession.current = null;
              setFollowing(null);
              requestAnimationFrame(focusPrimary);
            }} type="button">返回今天</button>
          </div>
        </div> : null}
        {allowCapture && (browserRecordingEnabled || toySyncEnabled) && <nav aria-label="其他记录方式" className={styles.secondary}>
          {browserRecordingEnabled ? <button disabled={!recordingRecoveryReady} onClick={() => openCapture("upload")} type="button"><Icon name="upload" />上传录音</button> : null}
          {toySyncEnabled ? <>
            <button disabled={!recordingRecoveryReady} onClick={() => openCapture("toy")} type="button"><Icon name="toy" />玩偶导入</button>
          </> : null}
        </nav>}
        {!recordingRecoveryReady && allowCapture && <p className={styles.processingMessage} role="status">正在核对本地录音…</p>}
        {waiting && <div className={styles.recordingActions}>
          <button className={styles.waitCancel} onClick={cancelCapture} ref={cancelWait} type="button">取消等待</button>
        </div>}
        {recording && <div className={styles.recordingActions}>
          <time aria-label={`录音时长 ${elapsed}`}>{elapsed}</time>
          <span aria-hidden="true" className={styles.secondaryRule} />
          <button onClick={cancelCapture} type="button">取消录音</button>
        </div>}
        {recording && snapshot.durationHint !== "none" && <p className={styles.processingMessage}>你可以继续讲述，也可以结束录音后开始整理。</p>}
      </div>
    </section>
    <TodayRecords disabled={waiting || recording || stopping} history={session.history}
      historyState={session.historyState} refreshHistory={session.refreshHistory} />
    </div>
    </div>
    <div aria-atomic="true" className={styles.sr} role="status">{notice}</div>
    <ReflectionJDialog close={closePanel} fallbackFocus={focusPrimary} step={panel} title={panel ? panelTitles[panel] : ""}>
      {panel === "source" && <form className={`${flows.form} ${flows.sourceForm}`} onSubmit={(event) => { event.preventDefault(); void startCapture(); }}>
        {recorderError && <p className={flows.error} role="alert">{recorderError}</p>}
        <SourceOptions onChange={setCaptureSource} showDescription value={captureSource} />
        <div className={flows.actions}>
          {recorderError
            ? <button className={flows.link} onClick={() => setPanel("upload")} type="button">上传录音</button>
            : <button className={flows.link} onClick={closePanel} type="button">取消</button>}
          {!unsupportedRecorder && <button className={flows.primary} disabled={!captureSource} type="submit">{recorderError ? "重新尝试" : "开始录音"}</button>}
        </div>
      </form>}
      {panel === "review" && recovery && <>
        <dl className={flows.details}>
          <div className={flows.detailDate}><dt>录音日期</dt><dd><time dateTime={recovery.recordingDate}>{recovery.recordingDate}</time></dd></div>
          {recovery.clientReportedDurationMs !== undefined && <div className={flows.detailDuration}><dt>时长</dt><dd>{formatRecordingDuration(recovery.clientReportedDurationMs)}</dd></div>}
          {recovery.sourceOrigin && <div className={flows.detailSource}><dt>来源</dt><dd>{SOURCES[recovery.sourceOrigin].label}</dd></div>}
          {recovery.inputAdapter === "file_picker" && candidateFile && <div className={flows.detailSource}><dt>原文件</dt><dd>{candidateFile.name}</dd></div>}
        </dl>
        {!recovery.sourceOrigin && <SourceOptions onChange={(source) => void session.setRecordingRecoverySource(source)} value={null} />}
        {recovery.errorMessage && <p className={flows.error} role="alert">{recovery.errorMessage}</p>}
        {recovery.localCopy === "unavailable" && <p className={flows.error} role="alert">无法暂存到此浏览器。离开前请先下载原录音。</p>}
        <div className={`${flows.actions} ${flows.reviewActions}`}>
          <button className={flows.link} disabled={recovery.localCopy === "saving"} onClick={() => {
            closePanel();
            if (recovery.localCopy === "saved") setNotice("本地录音已保留，稍后可以查看。");
          }} type="button">保留到稍后</button>
          <button className={flows.primary} disabled={!candidateFile || !recovery.sourceOrigin || recovery.localCopy === "saving"} onClick={() => void continueRecordingUpload()} type="button">{recovery.errorMessage ? "重试上传" : "开始整理"}</button>
        </div>
        <div aria-label="录音工具" className={flows.tools} role="group">
          {candidateFile && downloadUrl && <a className={flows.link} download={candidateFile.name} href={downloadUrl}>下载原录音</a>}
          {browserRecordingEnabled && recovery.inputAdapter !== "file_picker" &&
            <button className={flows.link} onClick={() => setPanel("rerecord")} type="button">重新录制</button>}
          <button className={`${flows.link} ${flows.dangerText}`} onClick={() => setPanel("delete")} type="button">删除本地录音</button>
        </div>
        {candidateFile && downloadUrl && <details className={flows.playback}>
          <summary>试听原录音</summary>
          <audio aria-label="试听原录音" controls preload="metadata" src={downloadUrl} />
        </details>}
      </>}
      {panel === "recovery" && recovery && <ReflectionRecordingRecovery onContinueUpload={() => void continueRecordingUpload()} session={session} />}
      {(panel === "delete" || panel === "rerecord") && <>
        <p className={flows.message}>确认后会移除当前本地录音。你可以先返回确认页下载备份。</p>
        {recovery?.errorMessage && <p className={flows.error} role="alert">{recovery.errorMessage}</p>}
        <div className={flows.actions}>
          <button className={flows.link} data-flow-focus disabled={discarding} onClick={closePanel} type="button">保留录音</button>
          <button className={`${flows.primary} ${flows.danger}`} disabled={discarding} onClick={() => {
            setDiscarding(true);
            if (panel === "rerecord") setCaptureSource(recovery?.sourceOrigin ?? null);
            void session.discardRecordingDraft().finally(() => setDiscarding(false));
          }} type="button">{panel === "rerecord" ? "删除并重新选择" : "确认删除"}</button>
        </div>
      </>}
      {panel === "upload" && <form className={flows.form} onSubmit={(event) => { event.preventDefault(); void submitFile(); }}>
        <div className={flows.fileInput}>
          <label className={flows.file} htmlFor={fileId}>{uploadFile ? uploadFile.name : "选择录音文件"}</label>
          <input accept="audio/*,.webm,.m4a,.mp3,.wav,.ogg,.mp4" aria-label="选择录音文件" id={fileId} onChange={(event) => {
            chooseFile(event.currentTarget.files?.[0] ?? null);
            event.currentTarget.value = "";
          }} type="file" />
        </div>
        {uploadError && <p className={flows.error} role="alert">{uploadError}</p>}
        <SourceOptions onChange={setUploadSource} value={uploadSource} />
        <label className={flows.field}><span>录音发生在</span>
          <input max={recordingDate} onChange={(event) => setUploadDate(event.target.value)} required type="date" value={uploadDate || recordingDate} />
        </label>
        <div className={flows.actions}>
          <button className={flows.link} onClick={closePanel} type="button">返回今天</button>
          <button className={flows.primary} disabled={!uploadFile || !uploadSource} type="submit">开始整理</button>
        </div>
      </form>}
      {panel === "toy" && accountId && <><ToyAudioSync
        accountId={accountId}
        busy={uploading}
        className={flows.toy}
        destination="daily_reflection"
        onUpload={async (file, date, operationKey, source) => {
          if (sending.current || recovery) return false;
          setToyAttempt({ previousId: session.reflectionId });
          sending.current = operationKey;
          try {
            const accepted = await session.upload(file, source, date, { operationKey, inputAdapter: "toy_sync" });
            return accepted;
          } finally {
            if (sending.current === operationKey) sending.current = null;
          }
        }}
      />
        {toyReflectionId && <div className={flows.actions}>
          <Link className={flows.primary} href={reflectionSessionPath(toyReflectionId)}>查看这次整理</Link>
        </div>}
      </>}
    </ReflectionJDialog>
  </main>;
}
