import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { VoiceState } from "../types/chat";

interface OrbMeshCanvasProps {
  voiceState: VoiceState;
  amplitude: number; // Real micLevel or playbackLevel (0..1)
  bands?: number[]; // Real 32-band Web Audio frequency spectrum (0..1)
  isMuted?: boolean;
  compact?: boolean;
}

function extractBandEnergies(
  bands: number[] | undefined,
  fallbackAmp: number
): { low: number; mid: number; high: number } {
  if (!bands || bands.length === 0) {
    return { low: fallbackAmp, mid: fallbackAmp, high: fallbackAmp * 0.75 };
  }
  const len = bands.length;
  const lowEnd = Math.max(1, Math.floor(len * 0.25));
  const midEnd = Math.max(lowEnd + 1, Math.floor(len * 0.65));

  let lowSum = 0;
  let midSum = 0;
  let highSum = 0;

  for (let i = 0; i < len; i += 1) {
    const val = Math.max(0, Math.min(1, bands[i] || 0));
    if (i < lowEnd) lowSum += val;
    else if (i < midEnd) midSum += val;
    else highSum += val;
  }

  const low = lowSum / lowEnd;
  const mid = midSum / Math.max(1, midEnd - lowEnd);
  const high = highSum / Math.max(1, len - midEnd);
  return { low, mid, high };
}

const RIBBON_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uMid;
  uniform float uSwirl;
  uniform float uSeed;
  varying vec2 vUv;
  varying float vEnergy;

  void main() {
    vUv = uv;
    vec3 pos = position;

    float drive = max(uAmplitude, uMid);
    float wave1 = sin(pos.x * 2.6 + uTime * (1.25 + uSwirl) + uSeed) * cos(pos.y * 2.1 - uTime * 0.8 + uSeed);
    float wave2 = sin(pos.x * 4.5 - uTime * 1.45 + pos.y * 2.2) * 0.42;
    float disp = (wave1 + wave2) * (0.18 + drive * 0.48);

    pos.z += disp;
    pos.y += sin(pos.x * 2.1 + uTime * 0.95 + uSeed) * (0.10 + drive * 0.24);

    // Taper smoothly inside spherical boundary
    float rNorm = clamp(length(pos.xy) / 1.04, 0.0, 1.0);
    float sphereMask = sqrt(max(0.0, 1.0 - rNorm * rNorm * 0.92));
    pos.z *= sphereMask;

    vEnergy = clamp(wave1 * 0.5 + 0.55, 0.0, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const RIBBON_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uLow;
  uniform float uHigh;
  uniform float uListenMix;
  uniform float uThinkMix;
  uniform float uSpeakMix;
  uniform float uWarning;
  uniform float uMuted;
  uniform float uSeed;
  varying vec2 vUv;
  varying float vEnergy;

  void main() {
    float dist = length(vUv - vec2(0.5));
    float radialFade = smoothstep(0.5, 0.1, dist);

    // Flowing luminous silk filaments
    float strandA = sin(vUv.x * 11.5 + sin(vUv.y * 6.0 + uTime * 1.0 + uSeed) * 2.0 + uTime * 0.8);
    float strandB = cos(vUv.y * 9.5 - vUv.x * 6.0 + uTime * 0.65 - uSeed);
    float silk = smoothstep(-0.18, 0.9, strandA * 0.54 + strandB * 0.46 + vEnergy * 0.42);

    vec3 deepEmerald = vec3(0.015, 0.28, 0.20);
    vec3 liquidJade = vec3(0.08, 0.85, 0.58);
    vec3 listenCyan = vec3(0.14, 0.88, 0.94);
    vec3 thinkJade = vec3(0.18, 0.98, 0.72);
    vec3 brightMint = vec3(0.56, 0.98, 0.82);
    vec3 champagne = vec3(0.96, 0.89, 0.70);
    vec3 amberWarn = vec3(0.98, 0.66, 0.16);

    vec3 col = mix(deepEmerald, liquidJade, silk);
    // Attentive cyan-teal ribbons when user speaks
    col = mix(col, listenCyan, uListenMix * pow(silk, 1.5) * (0.34 + uAmplitude * 0.46));
    // Intense neural mint-emerald core energy when AI thinks/searches
    col = mix(col, thinkJade, uThinkMix * pow(silk, 1.35) * 0.58);
    // Warm radiant champagne silk resonance when VaaniFlow speaks
    col = mix(col, brightMint, pow(silk, 1.8) * (0.68 + uAmplitude * 0.4));
    col += champagne * pow(max(0.0, silk), 3.0) * (0.30 + uSpeakMix * (0.45 + uLow * 0.45) + uHigh * 0.28);

    if (uMuted > 0.01) {
      vec3 mutedSlate = vec3(0.32, 0.46, 0.44);
      col = mix(col, mutedSlate, uMuted * 0.62);
    }

    if (uWarning > 0.01) {
      col = mix(col, amberWarn, uWarning * 0.78);
    }

    float vFeather = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.84, vUv.y);
    float alpha = radialFade * vFeather * (0.56 + silk * 0.40 + uAmplitude * 0.18 + uThinkMix * 0.10);
    gl_FragColor = vec4(col, clamp(alpha * (1.0 - uMuted * 0.38), 0.0, 0.96));
  }
`;

const CORE_DEPTH_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec3 vLocalPos;
  void main() {
    vLocalPos = position;
    vNormal = normalize(normalMatrix * normal);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CORE_DEPTH_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uLow;
  uniform float uListenMix;
  uniform float uThinkMix;
  uniform float uSpeakMix;
  uniform float uWarning;
  uniform float uMuted;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec3 vLocalPos;

  void main() {
    vec3 v = normalize(vViewPos);
    vec3 n = normalize(vNormal);
    float fresnel = pow(1.0 - max(0.0, dot(v, n)), 2.2);

    float flow = 0.5 + 0.5 * sin(vLocalPos.x * 2.8 + uTime * 0.75 + sin(vLocalPos.y * 2.5 - uTime * 0.5));
    float radial = length(vLocalPos.xy);
    float centerBeam = exp(-radial * (1.52 - uLow * 0.35 - uThinkMix * 0.25));

    vec3 obsidian = vec3(0.01, 0.035, 0.03);
    vec3 deepEmerald = vec3(0.03, 0.28, 0.20);
    vec3 jade = vec3(0.12, 0.84, 0.58);
    vec3 cyanCore = vec3(0.14, 0.85, 0.92);
    vec3 goldCore = vec3(0.95, 0.87, 0.66);
    vec3 amberWarn = vec3(0.95, 0.62, 0.14);

    vec3 col = mix(obsidian, deepEmerald, flow * 0.5 + centerBeam * 0.38);
    vec3 activeCoreTint = jade;
    activeCoreTint = mix(activeCoreTint, cyanCore, uListenMix * 0.52);
    activeCoreTint = mix(activeCoreTint, goldCore, uSpeakMix * (0.38 + uLow * 0.34));

    col += activeCoreTint * (fresnel * 0.52 + centerBeam * (0.24 + uAmplitude * 0.38 + uThinkMix * 0.24));

    if (uMuted > 0.01) {
      col = mix(col, vec3(0.10, 0.16, 0.16), uMuted * 0.55);
    }

    if (uWarning > 0.01) {
      col = mix(col, amberWarn, fresnel * uWarning * 0.72);
    }

    gl_FragColor = vec4(col, 0.90);
  }
`;

const GLASS_SHELL_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec3 vWorldNormal;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const GLASS_SHELL_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uHigh;
  uniform float uListenMix;
  uniform float uThinkMix;
  uniform float uSpeakMix;
  uniform float uWarning;
  uniform float uMuted;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying vec3 vWorldNormal;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vViewPos);
    float ndv = max(0.0, dot(n, v));
    float fresnel = pow(1.0 - ndv, 2.75);

    // Primary smooth studio glass reflection dome (top-left pearl-white arc)
    vec3 keyDir = normalize(vec3(-0.52, 0.74, 0.65));
    vec3 halfKey = normalize(keyDir + v);
    float specKey = pow(max(0.0, dot(n, halfKey)), 64.0);
    float domeSheen = smoothstep(0.56, 0.94, dot(n, normalize(vec3(-0.34, 0.78, 0.52)))) * (0.36 + uHigh * 0.18);

    // Warm champagne studio rim reflection (right & lower rim)
    vec3 rimDir = normalize(vec3(0.76, 0.35, 0.38));
    vec3 halfRim = normalize(rimDir + v);
    float specChampagne = pow(max(0.0, dot(n, halfRim)), 34.0) * (0.50 + uSpeakMix * 0.28);

    // Bottom caustic bounce inside liquid glass
    float bottomCaustic = smoothstep(0.18, 0.88, -vWorldNormal.y) * fresnel;

    // Rotating subtle aurora scan across glass when processing
    float scanWave = 0.5 + 0.5 * sin(vWorldNormal.y * 5.0 - uTime * 2.8);
    float thinkRim = fresnel * scanWave * uThinkMix;

    vec3 pearlWhite = vec3(0.97, 0.99, 0.98);
    vec3 champagne = vec3(0.96, 0.89, 0.72);
    vec3 jadeRim = vec3(0.26, 0.92, 0.68);
    vec3 cyanRim = vec3(0.20, 0.90, 0.96);
    vec3 emeraldRim = vec3(0.08, 0.72, 0.50);
    vec3 amberWarn = vec3(0.98, 0.68, 0.16);

    vec3 rimColor = mix(emeraldRim, cyanRim, uListenMix * 0.75);
    rimColor = mix(rimColor, champagne, uSpeakMix * 0.48);

    vec3 col = rimColor * fresnel * (0.68 + uAmplitude * 0.32);
    col += mix(jadeRim, cyanRim, uListenMix * 0.6) * bottomCaustic * (0.95 + uAmplitude * 0.50);
    col += pearlWhite * (specKey * (0.88 + uHigh * 0.25) + domeSheen);
    col += champagne * (specChampagne + pow(fresnel, 4.0) * (0.4 + uSpeakMix * 0.38));
    col += vec3(0.32, 0.98, 0.76) * thinkRim * 0.55;

    if (uMuted > 0.01) {
      col = mix(col, vec3(0.42, 0.52, 0.52) * (fresnel + 0.25), uMuted * 0.55);
    }

    if (uWarning > 0.01) {
      col = mix(col, amberWarn * (fresnel + 0.3), uWarning * 0.76);
    }

    float alpha = clamp(
      fresnel * 0.74 + specKey * 0.75 + domeSheen * 0.62 + specChampagne * 0.45 + thinkRim * 0.2 + 0.04,
      0.0,
      0.96
    );
    gl_FragColor = vec4(col, alpha);
  }
`;

function createSparkleTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  if (ctx) {
    const cx = 32;
    const cy = 32;
    const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, 26);
    g.addColorStop(0, "rgba(255, 252, 240, 1)");
    g.addColorStop(0.28, "rgba(232, 220, 178, 0.85)");
    g.addColorStop(0.6, "rgba(52, 211, 153, 0.25)");
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);

    // Subtle 4-point diamond light cross
    ctx.strokeStyle = "rgba(255, 250, 235, 0.85)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx, 6);
    ctx.lineTo(cx, 58);
    ctx.moveTo(6, cy);
    ctx.lineTo(58, cy);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export function OrbMeshCanvas({
  voiceState,
  amplitude,
  bands,
  isMuted = false,
  compact = false,
}: OrbMeshCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<VoiceState>(voiceState);
  const ampRef = useRef<number>(amplitude);
  const bandsRef = useRef<number[] | undefined>(bands);
  const mutedRef = useRef<boolean>(isMuted);
  const redrawRef = useRef<(() => void) | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    stateRef.current = voiceState;
    ampRef.current = amplitude;
    bandsRef.current = bands;
    mutedRef.current = isMuted;
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion) {
      redrawRef.current?.();
    }
  }, [amplitude, bands, isMuted, voiceState]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer | null = null;
    let sparkleTex: THREE.Texture | null = null;
    let rafId = 0;

    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const getBoxSize = () => ({
      w: Math.max(96, container.clientWidth || 220),
      h: Math.max(96, container.clientHeight || 220),
    });

    const initialSize = getBoxSize();
    renderer.setPixelRatio(1);
    renderer.setSize(initialSize.w * 2, initialSize.h * 2, false);
    renderer.setViewport(0, 0, initialSize.w * 2, initialSize.h * 2);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.pointerEvents = "none";
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      34,
      initialSize.w / initialSize.h,
      0.1,
      30
    );
    camera.position.set(0, 0.04, 4.95);
    camera.lookAt(0, -0.06, 0);

    const onResize = () => {
      if (!renderer) return;
      const { w, h } = getBoxSize();
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(1);
      renderer.setSize(w * 2, h * 2, false);
      renderer.setViewport(0, 0, w * 2, h * 2);
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(onResize)
        : null;
    resizeObserver?.observe(container);

    const keyLight = new THREE.DirectionalLight(0xf6faf7, 1.9);
    keyLight.position.set(-3.2, 4.4, 4.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x6ee7b7, 1.5);
    rimLight.position.set(3.6, -2.2, -2.0);
    scene.add(rimLight);

    const coreLight = new THREE.PointLight(0x34d399, 1.2, 6);
    coreLight.position.set(0, 0, 0.4);
    scene.add(coreLight);

    const orbGroup = new THREE.Group();
    orbGroup.position.y = 0.08;
    scene.add(orbGroup);

    // 1. Smooth Obsidian-Emerald Depth Core
    const coreGeo = new THREE.SphereGeometry(1.06, 72, 72);
    const coreMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAmplitude: { value: 0.1 },
        uLow: { value: 0.1 },
        uListenMix: { value: 0 },
        uThinkMix: { value: 0 },
        uSpeakMix: { value: 0 },
        uWarning: { value: 0 },
        uMuted: { value: 0 },
      },
      vertexShader: CORE_DEPTH_VERTEX,
      fragmentShader: CORE_DEPTH_FRAGMENT,
      transparent: true,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    orbGroup.add(coreMesh);

    // 2. Three Swirling Internal Liquid-Emerald & Jade Silk Ribbons
    const ribbonGeo = new THREE.PlaneGeometry(2.08, 1.24, 80, 44);
    const makeRibbonMat = (seed: number) =>
      new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: seed },
          uAmplitude: { value: 0.1 },
          uLow: { value: 0.1 },
          uMid: { value: 0.1 },
          uHigh: { value: 0.1 },
          uSwirl: { value: 0 },
          uListenMix: { value: 0 },
          uThinkMix: { value: 0 },
          uSpeakMix: { value: 0 },
          uWarning: { value: 0 },
          uMuted: { value: 0 },
          uSeed: { value: seed },
        },
        vertexShader: RIBBON_VERTEX_SHADER,
        fragmentShader: RIBBON_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      });

    const ribbonMatA = makeRibbonMat(0.0);
    const ribbonMatB = makeRibbonMat(1.85);
    const ribbonMatC = makeRibbonMat(3.4);

    const ribbonA = new THREE.Mesh(ribbonGeo, ribbonMatA);
    ribbonA.position.set(0, 0.04, 0.14);
    ribbonA.rotation.set(-0.22, 0.12, -0.2);
    orbGroup.add(ribbonA);

    const ribbonB = new THREE.Mesh(ribbonGeo, ribbonMatB);
    ribbonB.position.set(0, -0.05, -0.05);
    ribbonB.rotation.set(0.32, -0.42, 0.24);
    orbGroup.add(ribbonB);

    const ribbonC = new THREE.Mesh(ribbonGeo, ribbonMatC);
    ribbonC.position.set(0, 0.0, 0.05);
    ribbonC.rotation.set(-0.08, 0.55, 0.48);
    orbGroup.add(ribbonC);

    // 3. Smooth Liquid-Glass Outer Shell (Pearl Specular + State Rim)
    const shellGeo = new THREE.SphereGeometry(1.16, 96, 96);
    const shellMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uAmplitude: { value: 0.1 },
        uHigh: { value: 0.1 },
        uListenMix: { value: 0 },
        uThinkMix: { value: 0 },
        uSpeakMix: { value: 0 },
        uWarning: { value: 0 },
        uMuted: { value: 0 },
      },
      vertexShader: GLASS_SHELL_VERTEX,
      fragmentShader: GLASS_SHELL_FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    const shellMesh = new THREE.Mesh(shellGeo, shellMat);
    orbGroup.add(shellMesh);

    // 4. State-Responsive Orbital Rings + Star Flares + Dew-Drop Particles
    const ringGeoA = new THREE.TorusGeometry(1.58, 0.0085, 16, 180);
    const ringMatA = new THREE.MeshBasicMaterial({
      color: 0xead8ae,
      transparent: true,
      opacity: 0.76,
    });
    const ringA = new THREE.Mesh(ringGeoA, ringMatA);
    ringA.rotation.set(1.24, 0.36, -0.24);
    orbGroup.add(ringA);

    const ringGeoB = new THREE.TorusGeometry(1.44, 0.006, 16, 180);
    const ringMatB = new THREE.MeshBasicMaterial({
      color: 0x6ee7b7,
      transparent: true,
      opacity: 0.56,
    });
    const ringB = new THREE.Mesh(ringGeoB, ringMatB);
    ringB.rotation.set(-1.12, 0.44, 0.3);
    orbGroup.add(ringB);

    const ringGeoC = new THREE.TorusGeometry(1.32, 0.0045, 16, 180);
    const ringMatC = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.42,
    });
    const ringC = new THREE.Mesh(ringGeoC, ringMatC);
    ringC.rotation.set(0.68, -0.82, 0.52);
    orbGroup.add(ringC);

    sparkleTex = createSparkleTexture();
    const flareMatA = new THREE.SpriteMaterial({
      map: sparkleTex,
      color: 0xfff3d1,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flareA = new THREE.Sprite(flareMatA);
    flareA.scale.set(0.38, 0.38, 1);
    ringA.add(flareA);

    const flareB = new THREE.Sprite(flareMatA);
    flareB.scale.set(0.28, 0.28, 1);
    ringB.add(flareB);

    const dropletGeo = new THREE.SphereGeometry(0.036, 20, 20);
    const dropletMat = new THREE.MeshPhysicalMaterial({
      color: 0xd1fae5,
      emissive: 0x10b981,
      emissiveIntensity: 0.48,
      roughness: 0.08,
      metalness: 0.12,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.88,
    });
    const droplets: Array<{
      mesh: THREE.Mesh;
      radius: number;
      speed: number;
      offset: number;
      yAmp: number;
    }> = [];
    for (let i = 0; i < 14; i += 1) {
      const drop = new THREE.Mesh(dropletGeo, dropletMat);
      drop.scale.setScalar(0.5 + (i % 4) * 0.26);
      orbGroup.add(drop);
      droplets.push({
        mesh: drop,
        radius: 1.32 + (i % 4) * 0.14,
        speed: (i % 2 === 0 ? 1 : -1) * (0.2 + (i % 5) * 0.045),
        offset: i * 0.92,
        yAmp: ((i % 7) - 3) * 0.19,
      });
    }

    // 5. Luminous Holographic Pedestal directly under orb
    const pedGroup = new THREE.Group();
    pedGroup.position.set(0, -1.24, 0);
    scene.add(pedGroup);

    const pedOuterGeo = new THREE.RingGeometry(0.82, 0.855, 96);
    pedOuterGeo.rotateX(-Math.PI / 2);
    const pedOuterMat = new THREE.MeshBasicMaterial({
      color: 0x6ee7b7,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
    });
    const pedOuter = new THREE.Mesh(pedOuterGeo, pedOuterMat);
    pedGroup.add(pedOuter);

    const pedMidGeo = new THREE.RingGeometry(0.52, 0.55, 96);
    pedMidGeo.rotateX(-Math.PI / 2);
    const pedMidMat = new THREE.MeshBasicMaterial({
      color: 0xead8ae,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    });
    const pedMid = new THREE.Mesh(pedMidGeo, pedMidMat);
    pedMid.position.y = 0.02;
    pedGroup.add(pedMid);

    const pedDiscGeo = new THREE.CircleGeometry(0.46, 64);
    pedDiscGeo.rotateX(-Math.PI / 2);
    const pedDiscMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
    });
    const pedDisc = new THREE.Mesh(pedDiscGeo, pedDiscMat);
    pedDisc.position.y = 0.01;
    pedGroup.add(pedDisc);

    const pedFlare = new THREE.Sprite(flareMatA);
    pedFlare.position.set(0, 0.08, 0);
    pedFlare.scale.set(0.56, 0.42, 1);
    pedGroup.add(pedFlare);

    // Pre-allocated state target colors for zero GC churn per frame
    const colKeyIdle = new THREE.Color(0xf6faf7);
    const colKeySpeak = new THREE.Color(0xfff4d6);
    const colKeyListen = new THREE.Color(0xe6fffc);

    const colRimIdle = new THREE.Color(0x6ee7b7);
    const colRimListen = new THREE.Color(0x22d3ee);
    const colRimThink = new THREE.Color(0x10b981);
    const colRimSpeak = new THREE.Color(0xe8dcc0);
    const colRimWarn = new THREE.Color(0xf59e0b);

    const colRingCyan = new THREE.Color(0x67e8f9);
    const colRingGold = new THREE.Color(0xead8ae);
    const colRingJade = new THREE.Color(0x34d399);
    const colRingAmber = new THREE.Color(0xfbbf24);

    let elapsed = 0;
    let smoothedAmp = 0.08;
    let smoothedLow = 0.08;
    let smoothedMid = 0.08;
    let smoothedHigh = 0.06;
    let listenMix = 0;
    let thinkMix = 0;
    let speakMix = 0;
    let warningMix = 0;
    let mutedMix = 0;

    const tick = () => {
      const state = stateRef.current;
      const muted = mutedRef.current && state === "listening";
      const realAmp = muted ? 0 : ampRef.current;
      const bandVals = extractBandEnergies(
        muted ? undefined : bandsRef.current,
        realAmp
      );

      const isListening = state === "listening";
      const isProcessing =
        state === "transcribing" || state === "thinking" || state === "searching";
      const isSpeaking = state === "speaking";
      const isError = state === "error";
      const isInterrupted = state === "interrupted";

      let targetAmp = 0.08;
      let speedMult = 0.78;
      let swirlBoost = 0.0;

      if (isListening) {
        if (muted) {
          targetAmp = 0.04;
          speedMult = 0.35;
          swirlBoost = 0.0;
        } else {
          targetAmp = 0.14 + realAmp * 0.86;
          speedMult = 1.15 + realAmp * 1.85;
          swirlBoost = 0.45 + realAmp * 1.15;
        }
      } else if (isProcessing) {
        targetAmp = state === "searching" ? 0.46 : 0.36;
        speedMult = state === "searching" ? 2.4 : 1.9;
        swirlBoost = state === "searching" ? 1.55 : 1.25;
      } else if (isSpeaking) {
        targetAmp = 0.22 + realAmp * 0.78;
        speedMult = 1.25 + realAmp * 1.4;
        swirlBoost = 0.55 + realAmp * 0.95;
      } else if (isInterrupted || isError) {
        targetAmp = 0.05;
        speedMult = 0.42;
      }

      const blend = 0.14;
      smoothedAmp += (targetAmp - smoothedAmp) * 0.18;
      smoothedLow += (bandVals.low - smoothedLow) * 0.22;
      smoothedMid += (bandVals.mid - smoothedMid) * 0.22;
      smoothedHigh += (bandVals.high - smoothedHigh) * 0.22;

      listenMix += ((isListening ? 1 : 0) - listenMix) * blend;
      thinkMix += ((isProcessing ? 1 : 0) - thinkMix) * blend;
      speakMix += ((isSpeaking ? 1 : 0) - speakMix) * blend;
      warningMix += ((isError ? 1 : isInterrupted ? 0.35 : 0) - warningMix) * blend;
      mutedMix += ((muted ? 1 : 0) - mutedMix) * blend;

      if (!reduceMotion) {
        elapsed += 0.015 * speedMult;
      }

      // Dynamic lighting per cognitive state
      keyLight.color
        .copy(colKeyIdle)
        .lerp(colKeyListen, listenMix * 0.8)
        .lerp(colKeySpeak, speakMix * 0.85);
      keyLight.intensity = 1.75 + smoothedAmp * 0.55 + speakMix * 0.35;

      rimLight.color
        .copy(colRimIdle)
        .lerp(colRimListen, listenMix * 0.9)
        .lerp(colRimThink, thinkMix * 0.8)
        .lerp(colRimSpeak, speakMix * 0.7)
        .lerp(colRimWarn, warningMix);
      rimLight.intensity = 1.35 + smoothedAmp * 0.9 + thinkMix * 0.65;

      coreLight.color.copy(rimLight.color);
      coreLight.intensity = (0.9 + smoothedAmp * 1.4 + thinkMix * 0.8) * (1 - mutedMix * 0.65);

      // Anchor orb parent position cleanly; only allow tiny internal harmonic breathing scale within wrapper
      const harmonicScale =
        reduceMotion
          ? 1.0
          : 1.0 + speakMix * smoothedLow * 0.035 - listenMix * 0.015 * (1 - smoothedAmp);
      orbGroup.scale.setScalar(harmonicScale);
      orbGroup.position.y = 0.08;

      coreMat.uniforms.uTime.value = elapsed;
      coreMat.uniforms.uAmplitude.value = smoothedAmp;
      coreMat.uniforms.uLow.value = smoothedLow;
      coreMat.uniforms.uListenMix.value = listenMix;
      coreMat.uniforms.uThinkMix.value = thinkMix;
      coreMat.uniforms.uSpeakMix.value = speakMix;
      coreMat.uniforms.uWarning.value = warningMix;
      coreMat.uniforms.uMuted.value = mutedMix;

      shellMat.uniforms.uTime.value = elapsed;
      shellMat.uniforms.uAmplitude.value = smoothedAmp;
      shellMat.uniforms.uHigh.value = smoothedHigh;
      shellMat.uniforms.uListenMix.value = listenMix;
      shellMat.uniforms.uThinkMix.value = thinkMix;
      shellMat.uniforms.uSpeakMix.value = speakMix;
      shellMat.uniforms.uWarning.value = warningMix;
      shellMat.uniforms.uMuted.value = mutedMix;

      for (const mat of [ribbonMatA, ribbonMatB, ribbonMatC]) {
        mat.uniforms.uTime.value = elapsed;
        mat.uniforms.uAmplitude.value = smoothedAmp;
        mat.uniforms.uLow.value = smoothedLow;
        mat.uniforms.uMid.value = smoothedMid;
        mat.uniforms.uHigh.value = smoothedHigh;
        mat.uniforms.uSwirl.value = swirlBoost;
        mat.uniforms.uListenMix.value = listenMix;
        mat.uniforms.uThinkMix.value = thinkMix;
        mat.uniforms.uSpeakMix.value = speakMix;
        mat.uniforms.uWarning.value = warningMix;
        mat.uniforms.uMuted.value = mutedMix;
      }

      ribbonA.rotation.y = Math.sin(elapsed * 0.26) * (0.24 + speakMix * 0.12) + 0.12;
      ribbonB.rotation.y = -Math.cos(elapsed * 0.22) * (0.26 + thinkMix * 0.22) - 0.35;
      ribbonC.rotation.y = Math.sin(elapsed * 0.19 + 1.0) * (0.28 + listenMix * 0.14) + 0.45;

      // Distinct orbital kinematics per cognitive state:
      // Processing = gyroscopic precession; Listening = inward focused tightness; Speaking = radiant expansion
      const ringRadiusScale = 1.0 - listenMix * 0.045 + speakMix * (0.02 + smoothedMid * 0.05) - thinkMix * 0.025;
      ringA.scale.setScalar(ringRadiusScale);
      ringB.scale.setScalar(ringRadiusScale);
      ringC.scale.setScalar(1.0 + thinkMix * 0.06 + speakMix * smoothedHigh * 0.04);

      ringA.rotation.x = 1.24 + thinkMix * Math.sin(elapsed * 0.75) * 0.35;
      ringA.rotation.y = 0.36 + thinkMix * elapsed * 0.38;
      ringA.rotation.z = -0.24 + elapsed * (0.11 + speakMix * 0.08 + thinkMix * 0.18);

      ringB.rotation.x = -1.12 - thinkMix * Math.cos(elapsed * 0.65) * 0.32;
      ringB.rotation.y = 0.44 - thinkMix * elapsed * 0.32;
      ringB.rotation.z = 0.3 - elapsed * (0.14 + listenMix * 0.16);

      ringC.rotation.x = 0.68 + speakMix * Math.sin(elapsed * 0.5) * 0.14;
      ringC.rotation.z = 0.52 + elapsed * (0.09 + thinkMix * 0.28 + listenMix * 0.12);

      ringMatA.color
        .copy(colRingGold)
        .lerp(colRingCyan, listenMix * 0.65)
        .lerp(colRingAmber, warningMix * 0.8);
      ringMatB.color
        .copy(colRingJade)
        .lerp(colRingCyan, listenMix * 0.75)
        .lerp(colRingGold, speakMix * 0.55)
        .lerp(colRingAmber, warningMix * 0.7);
      ringMatC.color
        .copy(colRingJade)
        .lerp(colRingGold, speakMix * 0.7)
        .lerp(colRingAmber, warningMix * 0.7);

      const muteDim = 1 - mutedMix * 0.55;
      ringMatA.opacity = (0.56 + smoothedAmp * 0.34 + thinkMix * 0.12) * muteDim;
      ringMatB.opacity = (0.42 + smoothedAmp * 0.34 + listenMix * 0.14) * muteDim;
      ringMatC.opacity = (0.30 + smoothedHigh * 0.32 + thinkMix * 0.22) * muteDim;

      const fAngA = elapsed * (0.55 + thinkMix * 0.45);
      flareA.position.set(Math.cos(fAngA) * 1.58, Math.sin(fAngA) * 1.58, 0);
      const flareScaleA = 0.34 + smoothedHigh * 0.24 + speakMix * 0.10;
      flareA.scale.set(flareScaleA, flareScaleA, 1);

      const fAngB = -elapsed * (0.45 + listenMix * 0.3) + 2.1;
      flareB.position.set(Math.cos(fAngB) * 1.44, Math.sin(fAngB) * 1.44, 0);
      const flareScaleB = 0.24 + smoothedMid * 0.18;
      flareB.scale.set(flareScaleB, flareScaleB, 1);

      // Dew-drop particles tighten cleanly during thinking and ripple wider during speech
      const orbitSpread = 1.0 - thinkMix * 0.12 + speakMix * (0.03 + smoothedMid * 0.08);
      for (const d of droplets) {
        const ang = elapsed * d.speed + d.offset;
        const r = d.radius * orbitSpread;
        d.mesh.position.set(
          Math.cos(ang) * r,
          Math.sin(ang * 0.85) * (0.30 + smoothedAmp * 0.22) + d.yAmp * Math.sin(ang),
          Math.sin(ang) * r
        );
      }
      dropletMat.emissive.copy(rimLight.color);
      dropletMat.emissiveIntensity = (0.42 + smoothedAmp * 0.65 + thinkMix * 0.35) * muteDim;

      // Pedestal harmonic pulse
      const pedPulse = 1.0 + smoothedLow * 0.16 + speakMix * 0.04;
      pedGroup.scale.set(pedPulse, 1, pedPulse);
      pedDiscMat.color.copy(rimLight.color);
      pedDiscMat.opacity = (0.16 + smoothedAmp * 0.28 + thinkMix * 0.10) * muteDim;
      pedOuterMat.color.copy(ringMatB.color);
      pedOuterMat.opacity = (0.32 + smoothedAmp * 0.34) * muteDim;

      renderer?.render(scene, camera);

      if (!reduceMotion) {
        rafId = requestAnimationFrame(tick);
      }
    };

    redrawRef.current = tick;
    tick();

    return () => {
      redrawRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      coreGeo.dispose();
      coreMat.dispose();
      ribbonGeo.dispose();
      ribbonMatA.dispose();
      ribbonMatB.dispose();
      ribbonMatC.dispose();
      shellGeo.dispose();
      shellMat.dispose();
      ringGeoA.dispose();
      ringMatA.dispose();
      ringGeoB.dispose();
      ringMatB.dispose();
      ringGeoC.dispose();
      ringMatC.dispose();
      dropletGeo.dispose();
      dropletMat.dispose();
      pedOuterGeo.dispose();
      pedOuterMat.dispose();
      pedMidGeo.dispose();
      pedMidMat.dispose();
      pedDiscGeo.dispose();
      pedDiscMat.dispose();
      flareMatA.dispose();
      sparkleTex?.dispose();
      renderer?.dispose();
      container.innerHTML = "";
    };
  }, []);

  if (webglFailed) {
    return (
      <div
        aria-hidden="true"
        className={
          compact
            ? "vf-orb-fallback h-[120px] w-[120px] sm:h-[138px] sm:w-[138px]"
            : "vf-orb-fallback h-[208px] w-[208px] sm:h-[238px] sm:w-[238px]"
        }
      />
    );
  }

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className={
        compact
          ? "pointer-events-none flex items-center justify-center h-[120px] w-[120px] sm:h-[138px] sm:w-[138px] shrink-0"
          : "pointer-events-none flex items-center justify-center h-[208px] w-[208px] sm:h-[238px] sm:w-[238px] lg:h-[246px] lg:w-[246px] shrink-0"
      }
    />
  );
}
