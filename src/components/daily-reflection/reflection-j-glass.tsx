import { type CSSProperties, useEffect, useRef } from "react";

import optics from "./optics/reflection-glass.module.css";
import styles from "./reflection-today-j.module.css";

type GlassProps = Readonly<{ activeStream: MediaStream | null; processing?: boolean; taskState?: boolean }>;

const barWeights = [0.34, 0.62, 0.89, 0.54, 0.28];

function VoiceMeter({ stream }: Readonly<{ stream: MediaStream | null }>) {
  const meter = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = meter.current;
    if (!stream || !element || !window.AudioContext) return;
    const tracks = stream.getAudioTracks();
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    let context: AudioContext | undefined;
    let source: MediaStreamAudioSourceNode | undefined;
    let analyser: AnalyserNode | undefined;
    let interval: number | undefined;
    const stop = () => {
      window.clearInterval(interval);
      source?.disconnect();
      analyser?.disconnect();
      if (context && context.state !== "closed") void context.close().catch(() => {});
      source = undefined;
      analyser = undefined;
      context = undefined;
      element.style.removeProperty("--voice-level");
    };
    const sync = () => {
      if (preference.matches || !tracks.some(track => track.readyState === "live" && !track.muted)) {
        stop();
        return;
      }
      if (context) return;
      try {
        context = new AudioContext();
        source = context.createMediaStreamSource(stream);
        const reader = context.createAnalyser();
        analyser = reader;
        reader.fftSize = 512;
        source.connect(reader);
        if (context.state === "suspended") void context.resume().catch(() => {});
        const samples = new Float32Array(reader.fftSize);
        let previous = 0;
        interval = window.setInterval(() => {
          reader.getFloatTimeDomainData(samples);
          const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
          const level = Math.round(Math.min(1, Math.max(0, (rms - .012) * 6)) * 32) / 32;
          if (level !== previous) element.style.setProperty("--voice-level", String(level));
          previous = level;
        }, 80);
      } catch {
        stop();
      }
    };
    const activityEvents = ["mute", "unmute", "ended"] as const;
    for (const track of tracks) {
      for (const event of activityEvents) track.addEventListener(event, sync);
    }
    preference.addEventListener("change", sync);
    window.addEventListener("pagehide", stop);
    sync();
    return () => {
      stop();
      window.removeEventListener("pagehide", stop);
      preference.removeEventListener("change", sync);
      for (const track of tracks) {
        for (const event of activityEvents) track.removeEventListener(event, sync);
      }
    };
  }, [stream]);

  return <span className={styles.glassVoice} ref={meter}>
    <svg className={styles.glassVoiceArc} viewBox="0 0 100 100" fill="none">
      <path d="M22 83a43.5 43.5 0 0 0 63-8" stroke="currentColor" strokeWidth=".68" strokeLinecap="round" />
    </svg>
    <span className={styles.glassMeter}>
      {barWeights.map(weight => <i key={weight} style={{ "--bar-weight": weight } as CSSProperties} />)}
    </span>
  </span>;
}

export function ReflectionJGlass({ activeStream, processing = false, taskState = false }: GlassProps) {
  return (
    <>
      <span className={styles.glassShadow} aria-hidden="true" />
      <span className={styles.glassDisc} data-glass-disc="" aria-hidden="true">
        <span className={`${styles.glassMaterial} ${optics.refraction}`} />
        <span className={styles.glassOptics}>
          <span className={styles.glassIdleLight} />
          <span className={styles.glassPointerLight} data-glass-pointer-light>
            <span className={`${styles.glassSpecularMotion} ${optics.glint}`} />
          </span>
          {processing && <span className={styles.glassProcessingLight} />}
        </span>
        <span className={styles.glassSymbol} data-glass-symbol="">
          <svg className={styles.glassMic} viewBox="0 0 64 76" fill="none" stroke="currentColor" strokeWidth="4.1" strokeLinecap="round" strokeLinejoin="round">
            <rect x="21" y="7" width="22" height="39" rx="11" />
            <path d="M12 35v2a20 20 0 0 0 40 0v-2M32 57v12M21 69h22" />
          </svg>
          <svg className={styles.glassStop} viewBox="0 0 64 76" fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="round">
            <rect x="18" y="24" width="28" height="28" rx="4.5" />
          </svg>
          <svg className={styles.glassWait} viewBox="0 0 64 76" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="32" cy="38" r="17" />
            <path d="M32 28v11l6 4" />
          </svg>
          {(processing || taskState) && <svg className={styles.glassOrganize} viewBox="0 0 64 76" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 20h20M17 31h30M21 42h20M25 53h12" />
          </svg>}
        </span>
        <VoiceMeter stream={activeStream} />
      </span>
    </>
  );
}
