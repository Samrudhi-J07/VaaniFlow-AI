import { useCallback, useEffect, useRef, useState } from "react";
import type { MicStatus, PreferredLanguage, WordConfidence } from "../types/chat";

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: BrowserSpeechRecognitionResult;
  };
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function mapRecognitionLang(pref: PreferredLanguage): string {
  if (pref === "mr") return "mr-IN";
  if (pref === "hi") return "hi-IN";
  if (pref === "en") return "en-IN";
  if (typeof navigator !== "undefined" && navigator.language) {
    return navigator.language;
  }
  return "en-IN";
}

interface UseVoiceRecorderOptions {
  autoStopOnSilence: boolean;
  pauseAutoStop?: boolean;
  preferredLanguage?: PreferredLanguage;
  onRecordingComplete: (blob: Blob) => void;
  onError: (message: string) => void;
}

const SILENCE_THRESHOLD = 0.025;
const SILENCE_DURATION_MS = 1050;
const MAX_RECORDING_MS = 45000;
const WAVEFORM_BAR_COUNT = 32;
const EMPTY_WAVEFORM = new Array<number>(WAVEFORM_BAR_COUNT).fill(0.06);

function pickSupportedMimeType(): string {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/ogg;codecs=opus",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

export function useVoiceRecorder({
  autoStopOnSilence,
  pauseAutoStop = false,
  preferredLanguage = "auto",
  onRecordingComplete,
  onError,
}: UseVoiceRecorderOptions) {
  const [isRecording, setIsRecording] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [waveformBars, setWaveformBars] = useState<number[]>(EMPTY_WAVEFORM);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [liveFinalText, setLiveFinalText] = useState("");
  const [liveInterimText, setLiveInterimText] = useState("");
  const [liveWordConfidences, setLiveWordConfidences] = useState<WordConfidence[]>([]);
  const [liveConfidence, setLiveConfidence] = useState<number | null>(null);
  const [liveSpeechSupported] = useState<boolean>(() => getSpeechRecognitionCtor() !== null);

  const [micStatus, setMicStatus] = useState<MicStatus>(() => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      return "unavailable";
    }
    return "unknown";
  });

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const maxTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const cancelledRef = useRef(false);
  const isStartingRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const autoStopRef = useRef(autoStopOnSilence);
  const pauseAutoStopRef = useRef(pauseAutoStop);
  const mutedRef = useRef(false);
  const prefLangRef = useRef<PreferredLanguage>(preferredLanguage);
  const waveformSnapshotRef = useRef<number[]>(EMPTY_WAVEFORM);
  const elapsedRef = useRef(0);

  useEffect(() => {
    autoStopRef.current = autoStopOnSilence;
  }, [autoStopOnSilence]);

  useEffect(() => {
    pauseAutoStopRef.current = pauseAutoStop;
  }, [pauseAutoStop]);

  useEffect(() => {
    prefLangRef.current = preferredLanguage;
  }, [preferredLanguage]);

  const stopSpeechRecognition = useCallback(() => {
    const rec = speechRecRef.current;
    speechRecRef.current = null;
    if (rec) {
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore if already stopped
      }
    }
  }, []);

  const cleanup = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (maxTimerRef.current !== null) {
      window.clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
    stopSpeechRecognition();
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    mediaRecorderRef.current = null;
    mutedRef.current = false;
    setIsMuted(false);
    setAudioLevel(0);
    setWaveformBars(EMPTY_WAVEFORM);
    setIsRecording(false);
  }, [stopSpeechRecognition]);

  const toggleMute = useCallback(() => {
    if (!streamRef.current || !isRecording) return;
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    streamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    if (nextMuted) {
      setAudioLevel(0);
      setWaveformBars(EMPTY_WAVEFORM);
      stopSpeechRecognition();
    }
  }, [isRecording, stopSpeechRecognition]);

  const resetLiveTranscript = useCallback(() => {
    setLiveFinalText("");
    setLiveInterimText("");
    setLiveWordConfidences([]);
    setLiveConfidence(null);
    setElapsedMs(0);
    elapsedRef.current = 0;
  }, []);

  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !navigator.permissions ||
      !navigator.permissions.query
    ) {
      return;
    }
    let mounted = true;
    navigator.permissions
      .query({ name: "microphone" as PermissionName })
      .then((status) => {
        if (!mounted) return;
        const mapState = (state: PermissionState): MicStatus => {
          if (state === "granted") return "granted";
          if (state === "denied") return "denied";
          return "unknown";
        };
        setMicStatus(mapState(status.state));
        status.onchange = () => {
          if (mounted) setMicStatus(mapState(status.state));
        };
      })
      .catch(() => {
        // Safari/Firefox may not support querying 'microphone'
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const stopRecording = useCallback(() => {
    if (stopRequestedRef.current) return;
    stopSpeechRecognition();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state === "recording") {
      stopRequestedRef.current = true;
      cancelledRef.current = false;
      recorder.stop();
    } else if (!isStartingRef.current) {
      cleanup();
    }
  }, [cleanup, stopSpeechRecognition]);

  const cancelRecording = useCallback(() => {
    cancelledRef.current = true;
    stopRequestedRef.current = true;
    stopSpeechRecognition();
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    } else {
      cleanup();
    }
    resetLiveTranscript();
  }, [cleanup, resetLiveTranscript, stopSpeechRecognition]);

  const startRecording = useCallback(async () => {
    if (isStartingRef.current || mediaRecorderRef.current?.state === "recording") {
      return false;
    }
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setMicStatus("unavailable");
      onError("Microphone recording is unavailable in this browser. Use the text box below.");
      return false;
    }

    isStartingRef.current = true;
    stopRequestedRef.current = false;
    resetLiveTranscript();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      setMicStatus("granted");
      streamRef.current = stream;
      chunksRef.current = [];
      cancelledRef.current = false;

      const mimeType = pickSupportedMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const wasCancelled = cancelledRef.current;
        const blobType = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: blobType });
        cleanup();
        if (!wasCancelled) {
          onRecordingComplete(blob);
        }
      };

      // Concurrent real-time browser SpeechRecognition for instant streaming words & confidences
      const SpeechCtor = getSpeechRecognitionCtor();
      if (SpeechCtor) {
        try {
          const rec = new SpeechCtor();
          rec.continuous = true;
          rec.interimResults = true;
          rec.maxAlternatives = 1;
          rec.lang = mapRecognitionLang(prefLangRef.current);

          rec.onresult = (event: BrowserSpeechRecognitionEvent) => {
            const finalParts: string[] = [];
            const wordTokens: WordConfidence[] = [];
            let interimAcc = "";

            for (let i = 0; i < event.results.length; i += 1) {
              const res = event.results[i];
              const alt = res[0];
              if (!alt) continue;
              const segText = (alt.transcript || "").trim();
              if (!segText) continue;

              if (res.isFinal) {
                finalParts.push(segText);
                const conf =
                  typeof alt.confidence === "number" && alt.confidence > 0
                    ? Math.max(0.15, Math.min(1, alt.confidence))
                    : 0.88;
                for (const word of segText.split(/\s+/)) {
                  if (word) {
                    wordTokens.push({ word, confidence: Number(conf.toFixed(3)) });
                  }
                }
              } else {
                interimAcc += (interimAcc ? " " : "") + segText;
              }
            }

            setLiveFinalText(finalParts.join(" "));
            setLiveInterimText(interimAcc);
            setLiveWordConfidences(wordTokens);
            if (wordTokens.length > 0) {
              const avg =
                wordTokens.reduce((sum, w) => sum + w.confidence, 0) / wordTokens.length;
              setLiveConfidence(Number(avg.toFixed(3)));
            }
          };

          rec.onerror = () => {
            // Never interrupt MediaRecorder when Web Speech API encounters silence/network errors
          };

          rec.onend = () => {
            // Auto-restart while user is still recording if SpeechRecognition ended early
            if (
              speechRecRef.current === rec &&
              mediaRecorderRef.current?.state === "recording" &&
              !stopRequestedRef.current &&
              !cancelledRef.current
            ) {
              try {
                rec.start();
              } catch {
                // Ignore restart errors
              }
            }
          };

          speechRecRef.current = rec;
          rec.start();
        } catch {
          speechRecRef.current = null;
        }
      }

      // Audio level meter + real-time frequency waveform + silence detection
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const timeData = new Uint8Array(analyser.fftSize);
      const freqData = new Uint8Array(analyser.frequencyBinCount);
      let heardSpeech = false;
      let silenceStartedAt: number | null = null;
      const startedAt = performance.now();
      let lastUiUpdateAt = 0;

      const tick = () => {
        if (!mediaRecorderRef.current || mediaRecorderRef.current.state !== "recording") {
          return;
        }

        analyser.getByteTimeDomainData(timeData);
        let sumSquares = 0;
        for (let i = 0; i < timeData.length; i += 1) {
          const normalized = (timeData[i] - 128) / 128;
          sumSquares += normalized * normalized;
        }
        const rms = Math.sqrt(sumSquares / timeData.length);
        const level = Math.min(1, rms * 4.5);

          const now = performance.now();
        if (mutedRef.current) {
          if (now - lastUiUpdateAt >= 64) {
            lastUiUpdateAt = now;
            setAudioLevel(0);
            setWaveformBars(EMPTY_WAVEFORM);
            const nextElapsed = Math.round(now - startedAt);
            elapsedRef.current = nextElapsed;
            setElapsedMs(nextElapsed);
          }
          rafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (now - lastUiUpdateAt >= 32) {
          lastUiUpdateAt = now;
          setAudioLevel(level);
          const nextElapsed = Math.round(now - startedAt);
          elapsedRef.current = nextElapsed;
          setElapsedMs(nextElapsed);

          analyser.getByteFrequencyData(freqData);
          const usableBins = Math.min(freqData.length, 64);
          const step = Math.max(1, Math.floor(usableBins / WAVEFORM_BAR_COUNT));
          const bars: number[] = [];
          for (let b = 0; b < WAVEFORM_BAR_COUNT; b += 1) {
            const idx = Math.min(usableBins - 1, b * step);
            const energy = freqData[idx] / 255;
            const mirroredShape = 0.7 + 0.3 * Math.sin((b / (WAVEFORM_BAR_COUNT - 1)) * Math.PI);
            const barHeight = Math.max(0.08, Math.min(1, (energy * 0.85 + level * 0.25) * mirroredShape));
            bars.push(Number(barHeight.toFixed(3)));
          }
          waveformSnapshotRef.current = bars;
          setWaveformBars(bars);
        }

        if (rms >= SILENCE_THRESHOLD) {
          heardSpeech = true;
          silenceStartedAt = null;
        } else if (
          autoStopRef.current &&
          !pauseAutoStopRef.current &&
          !mutedRef.current &&
          heardSpeech &&
          now - startedAt > 850
        ) {
          if (silenceStartedAt === null) {
            silenceStartedAt = now;
          } else if (now - silenceStartedAt >= SILENCE_DURATION_MS) {
            stopRecording();
            return;
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      recorder.start(200);
      setIsRecording(true);
      isStartingRef.current = false;
      rafRef.current = requestAnimationFrame(tick);

      maxTimerRef.current = window.setTimeout(() => {
        stopRecording();
      }, MAX_RECORDING_MS);

      return true;
    } catch (err) {
      isStartingRef.current = false;
      cleanup();
      const domErr = err as DOMException;
      if (domErr?.name === "NotAllowedError" || domErr?.name === "PermissionDeniedError") {
        setMicStatus("denied");
        onError(
          "Microphone permission was denied. You can continue anytime using the text input below."
        );
      } else if (domErr?.name === "NotFoundError") {
        setMicStatus("unavailable");
        onError("No microphone device detected. Use the text input below to chat.");
      } else {
        onError("Could not start microphone capture. Please try again or type below.");
      }
      return false;
    }
  }, [cleanup, onError, onRecordingComplete, resetLiveTranscript, stopRecording]);

  return {
    isRecording,
    isMuted,
    audioLevel,
    waveformBars,
    waveformSnapshotRef,
    elapsedMs,
    elapsedRef,
    liveFinalText,
    liveInterimText,
    liveWordConfidences,
    liveConfidence,
    liveSpeechSupported,
    micStatus,
    startRecording,
    stopRecording,
    cancelRecording,
    toggleMute,
    resetLiveTranscript,
  };
}
