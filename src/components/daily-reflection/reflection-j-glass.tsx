import { type CSSProperties, useEffect, useId, useRef } from "react";

import styles from "./reflection-today-j.module.css";

type GlassProps = Readonly<{ activeStream: MediaStream | null; processing?: boolean; taskState?: boolean }>;

function GlassMaterial() {
  const gradientId = useId();
  return (
    <svg className={styles.glassMaterial} viewBox="0 0 280 280" aria-hidden="true">
      <defs>
        <radialGradient id={`${gradientId}-volume`} cx="47%" cy="43%" r="65%" fx="45%" fy="40%">
          <stop stopColor="#e3f5dd" stopOpacity=".79" />
          <stop offset=".56" stopColor="#d1ebc9" stopOpacity=".90" />
          <stop offset=".77" stopColor="#c1e3b8" stopOpacity=".91" />
          <stop offset=".91" stopColor="#a6d39c" stopOpacity=".96" />
          <stop offset="1" stopColor="#daefd1" />
        </radialGradient>
        <radialGradient id={`${gradientId}-window`} cx="43%" cy="45%" r="52%">
          <stop stopColor="#f5fff0" stopOpacity=".60" />
          <stop offset=".73" stopColor="#e7f9e0" stopOpacity=".48" />
          <stop offset="1" stopColor="#e5f8db" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${gradientId}-refract`} cx="75%" cy="88%" r="56%">
          <stop stopColor="#fbffed" stopOpacity=".87" />
          <stop offset=".32" stopColor="#e9ffd6" stopOpacity=".70" />
          <stop offset="1" stopColor="#e9ffdb" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${gradientId}-rim`} x1="0" x2=".85" y1=".16" y2=".97" gradientUnits="objectBoundingBox">
          <stop stopColor="#85b77f" />
          <stop offset=".24" stopColor="#abcfa6" />
          <stop offset=".49" stopColor="#c7e2be" />
          <stop offset=".73" stopColor="#8ebc83" />
          <stop offset="1" stopColor="#e0f5ca" />
        </linearGradient>
        <linearGradient id={`${gradientId}-inner-rim`} x1="0" x2="1" y1="0" y2="1" gradientUnits="objectBoundingBox">
          <stop stopColor="#fbfff6" />
          <stop offset=".41" stopColor="#efffe8" stopOpacity=".10" />
          <stop offset=".67" stopColor="#eeffe0" stopOpacity=".38" />
          <stop offset="1" stopColor="#fcfff6" stopOpacity=".96" />
        </linearGradient>
        <linearGradient id={`${gradientId}-caustic`} x1="0" x2=".8" y1="1" y2="0" gradientUnits="objectBoundingBox">
          <stop stopColor="#f5ffdc" stopOpacity="0" />
          <stop offset=".31" stopColor="#faffea" stopOpacity=".89" />
          <stop offset=".58" stopColor="#fffff7" />
          <stop offset="1" stopColor="#f5ffdc" stopOpacity="0" />
        </linearGradient>
        <filter id={`${gradientId}-soft`} x="-15%" y="-25%" width="130%" height="150%">
          <feGaussianBlur stdDeviation="4" />
        </filter>
      </defs>
      <circle cx="140" cy="140" r="138.8" fill={`url(#${gradientId}-volume)`} />
      <circle cx="140" cy="140" r="133" fill={`url(#${gradientId}-window)`} />
      <circle cx="140" cy="140" r="137.4" fill={`url(#${gradientId}-refract)`} />
      <circle cx="140" cy="140" r="138.8" fill="none" stroke={`url(#${gradientId}-rim)`} strokeWidth="1.85" />
      <circle cx="140" cy="139" r="136.1" fill="none" stroke={`url(#${gradientId}-inner-rim)`} strokeWidth="1.6" />
      <path d="M106 269c72 23 141-18 161-90-34 56-86 83-161 90Z" fill={`url(#${gradientId}-caustic)`} filter={`url(#${gradientId}-soft)`} />
      <path d="M112 271c62 15 132-18 151-80-31 52-82 79-151 80Z" fill={`url(#${gradientId}-caustic)`} opacity=".56" />
    </svg>
  );
}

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
  const edgeGlint = useId();
  return (
    <>
      <span className={styles.glassShadow} aria-hidden="true" />
      <span className={styles.glassDisc} aria-hidden="true">
        <GlassMaterial />
        <span className={styles.glassOptics}>
          <span className={styles.glassIdleLight} />
          <span className={styles.glassPointerLight} data-glass-pointer-light>
            <span className={styles.glassSpecularMotion}>
              <svg viewBox="0 0 100 100" aria-hidden="true">
                <defs>
                  <linearGradient id={edgeGlint} x1="0" x2="1" y1="1" y2="0">
                    <stop stopColor="#fefff6" stopOpacity="0" />
                    <stop offset=".5" stopColor="#fefff6" stopOpacity=".82" />
                    <stop offset="1" stopColor="#fefff6" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path d="M9.1 25.7a47.6 47.6 0 0 1 26.2-20.9" fill="none" stroke={`url(#${edgeGlint})`} strokeWidth=".56" />
                <g className={styles.glassSpecularFace}>
                  <path className={styles.glassSpecularSoft} d="M10.8 24.5c3.8-7.9 13.6-15.5 23.6-17.2 3.2-.5 3.8.9 1.9 2.3-8.4 5.1-15.3 13.8-22.8 18.7-2.1 1.2-3.8-.3-2.7-3.8Z" />
                  <path className={styles.glassSpecularCore} d="M13.8 24.1c3.4-6.2 11-12.2 17.5-13.7 3.4-.7 4.2.5 1.5 2.7-5.6 4.3-10.2 9.3-16.3 13.4-2.5 1.6-4.5.4-2.7-2.4Z" />
                </g>
              </svg>
            </span>
          </span>
          {processing && <span className={styles.glassProcessingLight} />}
        </span>
        <span className={styles.glassSymbol}>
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
