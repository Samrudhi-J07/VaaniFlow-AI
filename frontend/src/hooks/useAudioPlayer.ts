import { useCallback, useEffect, useRef, useState } from "react";

const BAND_COUNT = 32;
const EMPTY_BARS = new Array<number>(BAND_COUNT).fill(0.05);

interface QueuedClip {
  base64Data: string;
  mimeType: string;
  messageId?: string;
}

export function useAudioPlayer() {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [playbackLevel, setPlaybackLevel] = useState(0);
  const [playbackBars, setPlaybackBars] = useState<number[]>(EMPTY_BARS);
  const [playbackProgress, setPlaybackProgress] = useState(0);
  const [analyserConnected, setAnalyserConnected] = useState(false);
  const [activeMessageId, setActiveMessageId] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const playbackTokenRef = useRef(0);
  const queueRef = useRef<QueuedClip[]>([]);

  const cleanupAudio = useCallback((clearQueue = true) => {
    playbackTokenRef.current += 1;
    if (clearQueue) {
      queueRef.current = [];
    }
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.ontimeupdate = null;
      audioRef.current.pause();
      audioRef.current.src = "";
      audioRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setPlaybackLevel(0);
    setPlaybackBars(EMPTY_BARS);
    setPlaybackProgress(0);
    setAnalyserConnected(false);
    setIsSpeaking(false);
    if (clearQueue) {
      setActiveMessageId(null);
    }
  }, []);

  useEffect(() => () => cleanupAudio(true), [cleanupAudio]);

  const stop = useCallback(() => {
    cleanupAudio(true);
  }, [cleanupAudio]);

  const bindMessageId = useCallback((messageId: string) => {
    setActiveMessageId(messageId);
  }, []);

  const startClip = useCallback(
    async (base64Data: string, mimeType = "audio/mpeg", messageId?: string) => {
      cleanupAudio(false);
      const myToken = playbackTokenRef.current;

      try {
        const binaryString = atob(base64Data);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i += 1) {
          bytes[i] = binaryString.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: mimeType });
        const url = URL.createObjectURL(blob);

        if (playbackTokenRef.current !== myToken) {
          URL.revokeObjectURL(url);
          return;
        }

        objectUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        if (messageId) setActiveMessageId(messageId);
        setIsSpeaking(true);

        const advanceOrFinish = () => {
          if (playbackTokenRef.current !== myToken) return;
          const next = queueRef.current.shift();
          if (next) {
            void startClip(next.base64Data, next.mimeType, next.messageId ?? messageId);
          } else {
            cleanupAudio(true);
          }
        };

        audio.onended = advanceOrFinish;
        audio.onerror = advanceOrFinish;
        audio.ontimeupdate = () => {
          if (playbackTokenRef.current !== myToken || !audio.duration) return;
          setPlaybackProgress(Math.min(1, audio.currentTime / audio.duration));
        };

        // Connect Web Audio AnalyserNode when available for genuine multi-band TTS playback FFT
        let connected = false;
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext })
              .webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            audioCtxRef.current = ctx;
            if (ctx.state === "suspended") {
              await ctx.resume().catch(() => {});
            }
            const source = ctx.createMediaElementSource(audio);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.74;
            source.connect(analyser);
            analyser.connect(ctx.destination);

            connected = true;
            setAnalyserConnected(true);

            const timeData = new Uint8Array(analyser.fftSize);
            const freqData = new Uint8Array(analyser.frequencyBinCount);
            let lastUpdate = 0;

            const tick = () => {
              if (playbackTokenRef.current !== myToken || !audioRef.current) return;
              const now = performance.now();
              if (now - lastUpdate >= 32) {
                lastUpdate = now;
                analyser.getByteTimeDomainData(timeData);
                let sumSq = 0;
                for (let i = 0; i < timeData.length; i += 1) {
                  const norm = (timeData[i] - 128) / 128;
                  sumSq += norm * norm;
                }
                const rms = Math.sqrt(sumSq / timeData.length);
                const level = Math.min(1, rms * 5.0);
                setPlaybackLevel(level);

                analyser.getByteFrequencyData(freqData);
                const usable = Math.min(freqData.length, 64);
                const step = Math.max(1, Math.floor(usable / BAND_COUNT));
                const nextBars: number[] = [];
                for (let b = 0; b < BAND_COUNT; b += 1) {
                  const binIdx = Math.min(usable - 1, b * step);
                  const energy = freqData[binIdx] / 255;
                  const envelope = 0.72 + 0.28 * Math.sin((b / (BAND_COUNT - 1)) * Math.PI);
                  const val = Math.max(0.06, Math.min(1, (energy * 0.88 + level * 0.22) * envelope));
                  nextBars.push(Number(val.toFixed(3)));
                }
                setPlaybackBars(nextBars);
              }
              rafRef.current = requestAnimationFrame(tick);
            };
            rafRef.current = requestAnimationFrame(tick);
          }
        } catch {
          connected = false;
          setAnalyserConnected(false);
        }

        if (!connected) {
          const fallbackTick = () => {
            if (playbackTokenRef.current !== myToken || !audioRef.current) return;
            const cur = audioRef.current.currentTime;
            const dur = audioRef.current.duration || 1;
            const prog = Math.min(1, cur / dur);
            setPlaybackProgress(prog);
            setPlaybackLevel(audioRef.current.paused ? 0.05 : 0.28);
            const fallbackBars: number[] = [];
            for (let b = 0; b < BAND_COUNT; b += 1) {
              const bell = Math.sin((b / (BAND_COUNT - 1)) * Math.PI);
              const wave = 0.24 + 0.16 * Math.sin(prog * 18 + b * 0.35);
              fallbackBars.push(Number(Math.max(0.08, wave * bell).toFixed(3)));
            }
            setPlaybackBars(fallbackBars);
            rafRef.current = requestAnimationFrame(fallbackTick);
          };
          rafRef.current = requestAnimationFrame(fallbackTick);
        }

        await audio.play();
        if (playbackTokenRef.current !== myToken) {
          audio.pause();
        }
      } catch {
        if (playbackTokenRef.current === myToken) {
          cleanupAudio(true);
        }
      }
    },
    [cleanupAudio]
  );

  const playBase64 = useCallback(
    async (base64Data: string, mimeType = "audio/mpeg", messageId?: string) => {
      queueRef.current = [];
      await startClip(base64Data, mimeType, messageId);
    },
    [startClip]
  );

  const enqueueBase64 = useCallback(
    async (base64Data: string, mimeType = "audio/mpeg", messageId?: string) => {
      if (audioRef.current) {
        queueRef.current.push({ base64Data, mimeType, messageId });
        return;
      }
      await startClip(base64Data, mimeType, messageId);
    },
    [startClip]
  );

  return {
    isSpeaking,
    playbackLevel,
    playbackBars,
    playbackProgress,
    analyserConnected,
    activeMessageId,
    playBase64,
    enqueueBase64,
    bindMessageId,
    stop,
  };
}
