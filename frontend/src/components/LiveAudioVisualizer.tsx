import { useEffect, useRef } from "react";
import type { VoiceState } from "../types/chat";

interface LiveAudioVisualizerProps {
  visible: boolean;
  voiceState: VoiceState;
  isMuted?: boolean;
  micLevel: number;
  micBars: number[];
  playbackLevel: number;
  playbackBars: number[];
  playbackProgress?: number;
  analyserConnected?: boolean;
  compact?: boolean;
  className?: string;
}

interface DriftParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  alpha: number;
}

const DEFAULT_BARS = new Array<number>(32).fill(0.05);

function createParticles(count: number): DriftParticle[] {
  const list: DriftParticle[] = [];
  for (let i = 0; i < count; i += 1) {
    list.push({
      x: (i + 0.5) / count,
      y: 0.5 + ((i % 3) - 1) * 0.14,
      vx: (i % 2 === 0 ? 1 : -1) * (0.0007 + (i % 4) * 0.00025),
      vy: ((i % 5) - 2) * 0.00045,
      r: 1.1 + (i % 3) * 0.45,
      alpha: 0.25 + (i % 4) * 0.12,
    });
  }
  return list;
}

export function LiveAudioVisualizer({
  visible,
  voiceState,
  isMuted = false,
  micLevel,
  micBars,
  playbackLevel,
  playbackBars,
  playbackProgress = 0,
  analyserConnected = false,
  compact = false,
  className = "",
}: LiveAudioVisualizerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const redrawRef = useRef<(() => void) | null>(null);

  const propsRef = useRef({
    visible,
    voiceState,
    isMuted,
    micLevel,
    micBars,
    playbackLevel,
    playbackBars,
    playbackProgress,
    analyserConnected,
  });

  useEffect(() => {
    propsRef.current = {
      visible,
      voiceState,
      isMuted,
      micLevel,
      micBars,
      playbackLevel,
      playbackBars,
      playbackProgress,
      analyserConnected,
    };
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      redrawRef.current?.();
    }
  }, [
    analyserConnected,
    isMuted,
    micBars,
    micLevel,
    playbackBars,
    playbackLevel,
    playbackProgress,
    visible,
    voiceState,
  ]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Stop animation frames and clear canvas completely when hidden (idle / interrupted / error)
    if (!visible) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let width = Math.max(200, host.clientWidth || 360);
    let height = Math.max(36, host.clientHeight || (compact ? 42 : 52));

    const updateCanvasSize = () => {
      if (!host || !canvas) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      width = Math.max(180, host.clientWidth || 360);
      height = Math.max(36, host.clientHeight || (compact ? 42 : 52));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    updateCanvasSize();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateCanvasSize)
        : null;
    ro?.observe(host);

    const smoothedBars = new Array<number>(32).fill(0.04);
    const particles = createParticles(10);
    let phase = 0;
    let rafId = 0;

    const drawFrame = () => {
      const state = propsRef.current;
      if (!state.visible) {
        ctx.clearRect(0, 0, width, height);
        return;
      }

      const midY = height * 0.5;
      const padX = 14;
      const usableW = Math.max(80, width - padX * 2);

      const isListening = state.voiceState === "listening";
      const isSpeaking = state.voiceState === "speaking";
      const isProcessing =
        state.voiceState === "transcribing" ||
        state.voiceState === "thinking" ||
        state.voiceState === "searching";

      ctx.clearRect(0, 0, width, height);

      if (!reduceMotion) {
        phase += isListening || isSpeaking ? 0.055 : 0.04;
      }

      // PROCESSING STATE: restrained flowing emerald-teal shimmer beam (not a fake audio waveform)
      if (isProcessing) {
        ctx.strokeStyle = "rgba(110, 231, 183, 0.14)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padX, midY);
        ctx.lineTo(width - padX, midY);
        ctx.stroke();

        const sweepNorm = 0.5 + 0.44 * Math.sin(phase * 0.9);
        const sweepX = padX + sweepNorm * usableW;
        const beamW = usableW * 0.34;
        const grad = ctx.createLinearGradient(
          sweepX - beamW * 0.5,
          0,
          sweepX + beamW * 0.5,
          0
        );
        grad.addColorStop(0, "rgba(16, 185, 129, 0)");
        grad.addColorStop(0.5, "rgba(45, 212, 191, 0.85)");
        grad.addColorStop(1, "rgba(34, 211, 238, 0)");

        ctx.save();
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2.4;
        ctx.shadowColor = "rgba(34, 211, 238, 0.45)";
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo(Math.max(padX, sweepX - beamW * 0.5), midY);
        ctx.lineTo(Math.min(width - padX, sweepX + beamW * 0.5), midY);
        ctx.stroke();
        ctx.restore();

        if (!reduceMotion) {
          rafId = requestAnimationFrame(drawFrame);
        }
        return;
      }

      // LISTENING (actual mic analyser) or SPEAKING (actual TTS analyser or progress-synced wave)
      let targetBars: number[] = DEFAULT_BARS;
      let energy = 0.04;

      if (isListening) {
        if (state.isMuted) {
          targetBars = DEFAULT_BARS.map(() => 0.03);
          energy = 0.0;
        } else {
          targetBars = state.micBars.length ? state.micBars : DEFAULT_BARS;
          energy = state.micLevel;
        }
      } else if (isSpeaking) {
        if (state.analyserConnected && state.playbackBars.length > 0) {
          targetBars = state.playbackBars;
          energy = state.playbackLevel;
        } else {
          const prog = state.playbackProgress;
          energy = 0.24;
          targetBars = DEFAULT_BARS.map((_, i) => {
            const bell = Math.sin((i / 31) * Math.PI);
            const ripple = 0.22 + 0.14 * Math.sin(prog * 16 + i * 0.42);
            return Math.max(0.05, ripple * bell);
          });
        }
      }

      for (let i = 0; i < 32; i += 1) {
        const dest = targetBars[i] ?? 0.04;
        const rate = dest > smoothedBars[i] ? 0.38 : 0.2;
        smoothedBars[i] += (dest - smoothedBars[i]) * rate;
      }

      // Soft horizon guide
      ctx.strokeStyle = "rgba(110, 231, 183, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, midY);
      ctx.lineTo(width - padX, midY);
      ctx.stroke();

      // Restrained drifting particles only during active unmuted audio
      if (!reduceMotion && ((isListening && !state.isMuted && energy > 0.03) || isSpeaking)) {
        for (const p of particles) {
          p.x += p.vx * (1 + energy * 1.4);
          p.y += p.vy * (1 + energy * 1.2);
          if (p.x < 0.04) p.x = 0.96;
          if (p.x > 0.96) p.x = 0.04;
          if (p.y < 0.18 || p.y > 0.82) p.vy *= -1;
          const px = padX + p.x * usableW;
          const py = p.y * height;
          ctx.beginPath();
          ctx.arc(px, py, p.r, 0, Math.PI * 2);
          ctx.fillStyle = isSpeaking
            ? `rgba(167, 243, 208, ${p.alpha * (0.45 + energy * 0.55)})`
            : `rgba(34, 211, 238, ${p.alpha * (0.4 + energy * 0.6)})`;
          ctx.fill();
        }
      }

      // Layer 1: Smooth luminous frequency curves
      const curveGradient = ctx.createLinearGradient(padX, 0, width - padX, 0);
      if (isSpeaking) {
        curveGradient.addColorStop(0, "rgba(16, 185, 129, 0.35)");
        curveGradient.addColorStop(0.35, "rgba(45, 212, 191, 0.85)");
        curveGradient.addColorStop(0.55, "rgba(232, 220, 192, 0.88)");
        curveGradient.addColorStop(1, "rgba(16, 185, 129, 0.35)");
      } else {
        curveGradient.addColorStop(0, "rgba(16, 185, 129, 0.28)");
        curveGradient.addColorStop(0.38, "rgba(20, 184, 166, 0.82)");
        curveGradient.addColorStop(0.55, "rgba(34, 211, 238, 0.85)");
        curveGradient.addColorStop(1, "rgba(16, 185, 129, 0.28)");
      }

      const maxAmpH = height * (compact ? 0.38 : 0.42);
      const barCount = 32;

      const drawEnvelopeCurve = (sign: 1 | -1, scale: number, alpha: number) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = curveGradient;
        ctx.lineWidth = compact ? 1.5 : 1.75;
        ctx.shadowColor = isSpeaking
          ? "rgba(45, 212, 191, 0.36)"
          : "rgba(34, 211, 238, 0.34)";
        ctx.shadowBlur = 8;
        ctx.beginPath();

        for (let i = 0; i < barCount; i += 1) {
          const x = padX + (i / (barCount - 1)) * usableW;
          const amp = smoothedBars[i] * maxAmpH * scale;
          const y = midY + sign * amp;
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            const prevX = padX + ((i - 1) / (barCount - 1)) * usableW;
            const prevY = midY + sign * (smoothedBars[i - 1] * maxAmpH * scale);
            const cx = (prevX + x) * 0.5;
            ctx.quadraticCurveTo(prevX, prevY, cx, (prevY + y) * 0.5);
            if (i === barCount - 1) {
              ctx.lineTo(x, y);
            }
          }
        }
        ctx.stroke();
        ctx.restore();
      };

      drawEnvelopeCurve(-1, 1.0, state.isMuted ? 0.25 : 0.85);
      drawEnvelopeCurve(1, 0.88, state.isMuted ? 0.18 : 0.65);

      // Layer 2: Precision Mirrored Glass Audio Bars
      const slotW = usableW / barCount;
      const barW = Math.max(2, Math.min(3.5, slotW * 0.44));

      for (let i = 0; i < barCount; i += 1) {
        const x = padX + i * slotW + (slotW - barW) * 0.5;
        const barH = Math.max(2, smoothedBars[i] * maxAmpH * 1.68);
        const y = midY - barH * 0.5;

        const barGrad = ctx.createLinearGradient(0, y, 0, y + barH);
        if (state.isMuted) {
          barGrad.addColorStop(0, "rgba(148, 163, 184, 0.3)");
          barGrad.addColorStop(1, "rgba(148, 163, 184, 0.15)");
        } else if (isSpeaking) {
          barGrad.addColorStop(0, "rgba(232, 220, 192, 0.88)");
          barGrad.addColorStop(0.5, "rgba(45, 212, 191, 0.92)");
          barGrad.addColorStop(1, "rgba(16, 185, 129, 0.55)");
        } else {
          barGrad.addColorStop(0, "rgba(103, 232, 249, 0.9)");
          barGrad.addColorStop(0.5, "rgba(52, 211, 153, 0.94)");
          barGrad.addColorStop(1, "rgba(13, 148, 136, 0.6)");
        }

        ctx.fillStyle = barGrad;
        const radius = barW * 0.5;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(x, y, barW, barH, radius);
        } else {
          ctx.rect(x, y, barW, barH);
        }
        ctx.fill();
      }

      if (!reduceMotion) {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    redrawRef.current = drawFrame;
    drawFrame();

    return () => {
      redrawRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [compact, visible]);

  return (
    <div
      ref={hostRef}
      role={visible ? "img" : undefined}
      aria-hidden={!visible}
      aria-label={
        visible
          ? `Audio visualizer — ${
              isMuted && voiceState === "listening" ? "microphone muted" : voiceState
            }`
          : undefined
      }
      className={`relative w-full overflow-hidden rounded-full transition-all duration-300 ease-out ${
        compact ? "h-[42px]" : "h-[52px]"
      } ${
        visible
          ? "opacity-100 scale-y-100 border border-emerald-400/18 bg-[#071512]/60 backdrop-blur-xl shadow-[inset_0_1px_0_rgba(244,247,245,0.08),0_10px_28px_rgba(0,0,0,0.36)]"
          : "opacity-0 scale-y-75 pointer-events-none border-transparent bg-transparent shadow-none"
      } ${className}`}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
