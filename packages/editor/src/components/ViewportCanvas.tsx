import { useEffect, useRef, useState } from "react";
import { EvaluatedFrame, EvaluatedMesh, RigRuntime } from "@openrig/core";
import { getBuiltinModifierPlugins } from "@openrig/modifiers";
import {
  DriverBlender,
  MicLipSyncDriver,
  MouseGazeDriver,
  WebcamFaceDriver,
  WebcamTrackingMode,
} from "@openrig/renderer-webgl/drivers";
import { WebGL2RigRenderer } from "@openrig/renderer-webgl/renderer";
import { Vec2 } from "@openrig/spec";
import { useEditorStore } from "../store/editorStore.js";

function formatMediaError(err: unknown, device: "camera" | "mic"): string {
  const label = device === "camera" ? "摄像头" : "麦克风";
  const name = (err as { name?: string } | null)?.name ?? "";
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || /permission|denied/i.test(msg)) {
    return `${label}权限被拒绝：请在 Windows 设置 → 隐私和安全性 → ${label} 中允许访问`;
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError" || /not found|unavailable/i.test(msg)) {
    return `未检测到可用${label}，请检查设备连接或驱动`;
  }
  if (name === "NotReadableError" || name === "TrackStartError" || /in use|readable/i.test(msg)) {
    return `${label}正被其他程序占用，请关闭占用程序后重试`;
  }
  return msg ? `${label}启动失败：${msg}` : `${label}不可用`;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

function pointInTriangle(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;

  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;

  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-8) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4;
}

function hitTestMesh(mesh: EvaluatedMesh, pt: Vec2): boolean {
  if (!mesh.visible || mesh.opacity <= 0.001) return false;
  const { x, y, width, height } = mesh.bounds;
  if (pt[0] < x || pt[0] > x + width || pt[1] < y || pt[1] > y + height) {
    return false;
  }
  const verts = mesh.vertices;
  const idx = mesh.indices;
  for (let i = 0; i < idx.length; i += 3) {
    const ia = idx[i] * 2;
    const ib = idx[i + 1] * 2;
    const ic = idx[i + 2] * 2;
    if (
      pointInTriangle(
        pt[0],
        pt[1],
        verts[ia],
        verts[ia + 1],
        verts[ib],
        verts[ib + 1],
        verts[ic],
        verts[ic + 1],
      )
    ) {
      return true;
    }
  }
  return false;
}

const ROT_RING_RADIUS_CANVAS = 44;

export function ViewportCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const runtimeRef = useRef<RigRuntime | null>(null);
  const rendererRef = useRef<WebGL2RigRenderer | null>(null);
  const lastFrameRef = useRef<EvaluatedFrame | null>(null);
  const lastOverridesRef = useRef<Record<string, number>>({});
  const webcamPreviewRef = useRef<HTMLVideoElement>(null);
  const blenderRef = useRef<DriverBlender | null>(null);
  const mouseDriverRef = useRef<MouseGazeDriver | null>(null);
  const webcamDriverRef = useRef<WebcamFaceDriver | null>(null);
  const micDriverRef = useRef<MicLipSyncDriver | null>(null);
  const dragSeqRef = useRef(0);
  const dragRef = useRef<
    | { kind: "pan"; startX: number; startY: number; origPan: Vec2 }
    | { kind: "pivot"; nodeId: string; txKey: string }
    | {
        kind: "mesh_pos";
        nodeId: string;
        startLocalPt: Vec2;
        startClientX: number;
        startClientY: number;
        origPosition: Vec2;
        moved: boolean;
        txKey: string;
      }
    | { kind: "warp"; warpId: string; index: number; txKey: string }
    | {
        kind: "vertex";
        meshId: string;
        indices: number[];
        startCanvasPt: Vec2;
        startVerts: Record<number, Vec2>;
        txKey: string;
      }
    | {
        kind: "marquee";
        meshId: string;
        startCanvasPt: Vec2;
        curCanvasPt: Vec2;
        additive: boolean;
      }
    | { kind: "rot_pos"; nodeId: string; txKey: string }
    | {
        kind: "rot_angle";
        nodeId: string;
        center: Vec2;
        startAngleRad: number;
        origRotationDeg: number;
        txKey: string;
      }
    | null
  >(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Vec2>([0, 0]);
  const [spaceDown, setSpaceDown] = useState(false);
  const [activeDragKind, setActiveDragKind] = useState<string | null>(null);
  const [webcamStream, setWebcamStream] = useState<MediaStream | null>(null);
  const [webcamMode, setWebcamMode] = useState<WebcamTrackingMode | null>(null);
  const [webcamPreviewCollapsed, setWebcamPreviewCollapsed] = useState(false);

  const project = useEditorStore((s) => s.project);
  const assetUrls = useEditorStore((s) => s.assetUrls);
  const selectedId = useEditorStore((s) => s.selectedNodeId);
  const mode = useEditorStore((s) => s.mode);
  const vertexEditMode = useEditorStore((s) => s.vertexEditMode);
  const selectedVertexIndices = useEditorStore((s) => s.selectedVertexIndices);
  const webcamTracking = useEditorStore((s) => s.webcamTracking);
  const micLipSync = useEditorStore((s) => s.micLipSync);
  const setSelectedNode = useEditorStore((s) => s.setSelectedNode);
  const setVertexEditMode = useEditorStore((s) => s.setVertexEditMode);
  const setSelectedVertexIndices = useEditorStore((s) => s.setSelectedVertexIndices);
  const clearSelectedVertices = useEditorStore((s) => s.clearSelectedVertices);
  const setWebcamTracking = useEditorStore((s) => s.setWebcamTracking);
  const setMicLipSync = useEditorStore((s) => s.setMicLipSync);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  const commitOps = useEditorStore((s) => s.commitOps);
  const endTransaction = useEditorStore((s) => s.endTransaction);
  const updateWarpControlPoint = useEditorStore((s) => s.updateWarpControlPoint);
  const updateMeshVertexDeltas = useEditorStore((s) => s.updateMeshVertexDeltas);
  const loadDemoProject = useEditorStore((s) => s.loadDemoProject);

  const viewRef = useRef({ zoom: 1, pan: [0, 0] as Vec2 });
  viewRef.current = { zoom, pan };

  // Initialize renderer and parameter drivers once
  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    const renderer = new WebGL2RigRenderer(canvas);
    rendererRef.current = renderer;

    const blender = new DriverBlender([], { smoothingHz: 14 });
    const mouseDriver = new MouseGazeDriver({ priority: 10, attachWindowListener: false });
    const webcamDriver = new WebcamFaceDriver({ priority: 30 });
    const micDriver = new MicLipSyncDriver({ priority: 40 });
    blender.addDriver(mouseDriver);
    blenderRef.current = blender;
    mouseDriverRef.current = mouseDriver;
    webcamDriverRef.current = webcamDriver;
    micDriverRef.current = micDriver;
    if (useEditorStore.getState().mouseTracking) {
      void mouseDriver.connect();
    }

    return () => {
      mouseDriver.dispose();
      webcamDriver.dispose();
      micDriver.dispose();
      blenderRef.current = null;
      mouseDriverRef.current = null;
      webcamDriverRef.current = null;
      micDriverRef.current = null;
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Sync project into RigRuntime and DriverBlender parameter ranges
  useEffect(() => {
    if (!project || !rendererRef.current) return;
    blenderRef.current?.setParameters(project.parameters);
    if (!runtimeRef.current) {
      runtimeRef.current = new RigRuntime(project, getBuiltinModifierPlugins());
    } else {
      runtimeRef.current.setProject(project);
    }
  }, [project]);

  // Manage lazy webcam face tracking lifecycle
  useEffect(() => {
    const blender = blenderRef.current;
    const webcamDriver = webcamDriverRef.current;
    if (!blender || !webcamDriver) return;
    if (!webcamTracking) {
      webcamDriver.dispose();
      blender.removeDriver(webcamDriver.id);
      setWebcamStream(null);
      setWebcamMode(null);
      return;
    }
    let cancelled = false;
    setStatusMessage("正在启用摄像头面捕…");
    void webcamDriver
      .connect()
      .then(() => {
        if (cancelled) {
          webcamDriver.dispose();
          return;
        }
        blender.addDriver(webcamDriver);
        const mode = webcamDriver.getTrackingMode();
        setWebcamStream(webcamDriver.getStream());
        setWebcamMode(mode);
        setStatusMessage(
          mode === "mediapipe"
            ? "摄像头面捕已开启（高精度模式）"
            : "摄像头面捕已开启（基础头部追踪：模型未加载，可检查网络或本地模型）",
        );
      })
      .catch((err) => {
        console.warn("[OpenRig] Webcam connect failed:", err);
        webcamDriver.dispose();
        blender.removeDriver(webcamDriver.id);
        if (!cancelled) {
          setWebcamStream(null);
          setWebcamMode(null);
          setWebcamTracking(false);
          setStatusMessage(formatMediaError(err, "camera"));
        }
      });
    return () => {
      cancelled = true;
      webcamDriver.dispose();
      blender.removeDriver(webcamDriver.id);
      setWebcamStream(null);
      setWebcamMode(null);
    };
  }, [webcamTracking, setWebcamTracking, setStatusMessage]);

  // Attach active webcam stream to the collapsible mirrored preview element
  useEffect(() => {
    const el = webcamPreviewRef.current;
    if (!el) return;
    if (webcamTracking && webcamStream && !webcamPreviewCollapsed) {
      el.srcObject = webcamStream;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [webcamTracking, webcamStream, webcamPreviewCollapsed]);

  // Manage lazy microphone lip-sync lifecycle
  useEffect(() => {
    const blender = blenderRef.current;
    const micDriver = micDriverRef.current;
    if (!blender || !micDriver) return;
    if (!micLipSync) {
      micDriver.dispose();
      blender.removeDriver(micDriver.id);
      return;
    }
    let cancelled = false;
    setStatusMessage("正在启用麦克风口型…");
    void micDriver
      .connect()
      .then(() => {
        if (cancelled) {
          micDriver.dispose();
          return;
        }
        blender.addDriver(micDriver);
        setStatusMessage("麦克风口型已开启");
      })
      .catch((err) => {
        console.warn("[OpenRig] Mic connect failed:", err);
        micDriver.dispose();
        blender.removeDriver(micDriver.id);
        if (!cancelled) {
          setMicLipSync(false);
          setStatusMessage(formatMediaError(err, "mic"));
        }
      });
    return () => {
      cancelled = true;
      micDriver.dispose();
      blender.removeDriver(micDriver.id);
    };
  }, [micLipSync, setMicLipSync, setStatusMessage]);

  // Synchronously clear previous GPU textures on assetUrls change, then pack/upload atlas guarded by cancelled
  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    renderer.clearTextures();
    let cancelled = false;
    const entries = Object.entries(assetUrls);
    Promise.allSettled(
      entries.map(async ([id, url]) => ({ id, img: await loadImage(url) })),
    )
      .then((results) => {
        if (cancelled) return;
        const loaded: Record<string, HTMLImageElement> = {};
        for (const res of results) {
          if (res.status === "fulfilled") {
            loaded[res.value.id] = res.value.img;
          }
        }
        renderer.uploadTextures(loaded, { useAtlas: true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [assetUrls]);

  // Keyboard shortcuts (Space for pan, Escape to clear vertex selection / exit vertex edit mode, Arrows to nudge selected mesh)
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        setSpaceDown(true);
      } else if (e.key === "Escape") {
        const st = useEditorStore.getState();
        if (st.selectedVertexIndices.length > 0) {
          st.clearSelectedVertices();
        } else if (st.vertexEditMode) {
          st.setVertexEditMode(false);
        }
      } else if (
        e.key === "ArrowLeft" ||
        e.key === "ArrowRight" ||
        e.key === "ArrowUp" ||
        e.key === "ArrowDown"
      ) {
        const st = useEditorStore.getState();
        if (st.vertexEditMode || !st.selectedNodeId || !st.project) return;
        const node = st.project.nodes.find((n) => n.id === st.selectedNodeId);
        if (!node || node.type !== "mesh") return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        st.commitOps(
          [
            {
              op: "set_transform",
              nodeId: node.id,
              position: [
                Math.round((node.position[0] + dx) * 100) / 100,
                Math.round((node.position[1] + dy) * 100) / 100,
              ],
            },
          ],
          "已微调部件位置",
        );
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, []);

  // Animation loop
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const glCanvas = glCanvasRef.current;
      const overlay = overlayRef.current;
      const container = containerRef.current;
      const runtime = runtimeRef.current;
      const renderer = rendererRef.current;
      if (glCanvas && overlay && container && runtime && renderer) {
        const rect = container.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(1, Math.floor(rect.width * dpr));
        const h = Math.max(1, Math.floor(rect.height * dpr));
        if (glCanvas.width !== w || glCanvas.height !== h) {
          glCanvas.width = w;
          glCanvas.height = h;
          overlay.width = w;
          overlay.height = h;
        }

        const st = useEditorStore.getState();
        const blender = blenderRef.current;
        const mouseDriver = mouseDriverRef.current;
        if (mouseDriver) {
          const active = mouseDriver.getStatus() === "active";
          if (st.mouseTracking && !active) {
            void mouseDriver.connect();
          } else if (!st.mouseTracking && active) {
            mouseDriver.dispose();
          }
        }
        const overrides = blender
          ? blender.step(dt, st.paramOverrides)
          : { ...st.paramOverrides };
        lastOverridesRef.current = overrides;

        const frame = runtime.step(dt, overrides, st.autoAnimate);
        lastFrameRef.current = frame;

        renderer.render(frame, {
          pan: [viewRef.current.pan[0] * dpr, viewRef.current.pan[1] * dpr],
          zoom: viewRef.current.zoom,
          clearColor: [0, 0, 0, 0],
        });

        // Draw crisp 2D gizmo overlays
        const ctx = overlay.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, w, h);
          ctx.save();
          const curPan = viewRef.current.pan;
          const fit = Math.min(w / frame.width, h / frame.height);
          const effZoom = viewRef.current.zoom * fit;
          const sx = (pt: Vec2): Vec2 => [
            (pt[0] - frame.width * 0.5) * effZoom + w * 0.5 + curPan[0] * dpr,
            (pt[1] - frame.height * 0.5) * effZoom + h * 0.5 + curPan[1] * dpr,
          ];

          if (st.showWireframe) {
            ctx.strokeStyle = "rgba(56, 189, 248, 0.35)";
            ctx.lineWidth = 1;
            for (const m of frame.meshes) {
              if (!m.visible) continue;
              if (st.selectedNodeId && m.nodeId !== st.selectedNodeId) continue;
              ctx.beginPath();
              for (let i = 0; i < m.indices.length; i += 3) {
                const a = m.indices[i] * 2;
                const b = m.indices[i + 1] * 2;
                const c = m.indices[i + 2] * 2;
                const pa = sx([m.vertices[a], m.vertices[a + 1]]);
                const pb = sx([m.vertices[b], m.vertices[b + 1]]);
                const pc = sx([m.vertices[c], m.vertices[c + 1]]);
                ctx.moveTo(pa[0], pa[1]);
                ctx.lineTo(pb[0], pb[1]);
                ctx.lineTo(pc[0], pc[1]);
                ctx.closePath();
              }
              ctx.stroke();
            }
          }

          // Selected mesh dashed bounding box + amber pivot crosshair
          if (st.selectedNodeId) {
            const selMesh = frame.meshes.find((m) => m.nodeId === st.selectedNodeId);
            if (selMesh) {
              if (!st.vertexEditMode) {
                const p0 = sx([selMesh.bounds.x, selMesh.bounds.y]);
                const p1 = sx([
                  selMesh.bounds.x + selMesh.bounds.width,
                  selMesh.bounds.y + selMesh.bounds.height,
                ]);
                ctx.save();
                ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
                ctx.lineWidth = 1.25;
                ctx.setLineDash([4 * dpr, 3 * dpr]);
                ctx.strokeRect(p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]);
                ctx.restore();
              }
              const p = sx(selMesh.pivotCanvas);
              ctx.strokeStyle = "#f59e0b";
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.arc(p[0], p[1], 7 * dpr, 0, Math.PI * 2);
              ctx.moveTo(p[0] - 12 * dpr, p[1]);
              ctx.lineTo(p[0] + 12 * dpr, p[1]);
              ctx.moveTo(p[0], p[1] - 12 * dpr);
              ctx.lineTo(p[0], p[1] + 12 * dpr);
              ctx.stroke();
            }

            // Selected RotationDeformer pivot + rotation ring gizmo
            const selRot = st.project?.nodes.find(
              (n) => n.id === st.selectedNodeId && n.type === "rotation_deformer",
            );
            if (selRot && selRot.type === "rotation_deformer") {
              const c = sx(selRot.position);
              const rScreen = ROT_RING_RADIUS_CANVAS * effZoom;
              ctx.strokeStyle = "rgba(245, 158, 11, 0.9)";
              ctx.lineWidth = 1.75;
              ctx.beginPath();
              ctx.arc(c[0], c[1], rScreen, 0, Math.PI * 2);
              ctx.stroke();

              // Center pivot dot
              ctx.fillStyle = "#f59e0b";
              ctx.beginPath();
              ctx.arc(c[0], c[1], 5 * dpr, 0, Math.PI * 2);
              ctx.fill();

              // Angle knob on ring
              const rad = (selRot.rotation * Math.PI) / 180;
              const kx = c[0] + Math.cos(rad) * rScreen;
              const ky = c[1] + Math.sin(rad) * rScreen;
              ctx.beginPath();
              ctx.moveTo(c[0], c[1]);
              ctx.lineTo(kx, ky);
              ctx.stroke();
              ctx.fillStyle = "#38bdf8";
              ctx.strokeStyle = "#0c1117";
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(kx, ky, 5 * dpr, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            }
          }

          // Advanced mode WarpDeformer control cages
          if (st.mode === "advanced") {
            for (const warp of frame.debugWarps) {
              const isSelectedWarp = warp.nodeId === st.selectedNodeId;
              if (!isSelectedWarp && !st.showWireframe) continue;
              ctx.strokeStyle = warp.isVirtual
                ? "rgba(56, 189, 248, 0.45)"
                : "rgba(56, 189, 248, 0.9)";
              ctx.lineWidth = isSelectedWarp ? 1.5 : 1;

              for (let r = 0; r < warp.rows; r++) {
                ctx.beginPath();
                for (let c = 0; c < warp.cols; c++) {
                  const pt = sx(warp.controlPoints[r * warp.cols + c]);
                  if (c === 0) ctx.moveTo(pt[0], pt[1]);
                  else ctx.lineTo(pt[0], pt[1]);
                }
                ctx.stroke();
              }
              for (let c = 0; c < warp.cols; c++) {
                ctx.beginPath();
                for (let r = 0; r < warp.rows; r++) {
                  const pt = sx(warp.controlPoints[r * warp.cols + c]);
                  if (r === 0) ctx.moveTo(pt[0], pt[1]);
                  else ctx.lineTo(pt[0], pt[1]);
                }
                ctx.stroke();
              }

              if (!warp.isVirtual) {
                for (const rawPt of warp.controlPoints) {
                  const pt = sx(rawPt);
                  ctx.fillStyle = "#38bdf8";
                  ctx.strokeStyle = "#0c1117";
                  ctx.lineWidth = 1.5;
                  ctx.beginPath();
                  ctx.arc(pt[0], pt[1], 4.5 * dpr, 0, Math.PI * 2);
                  ctx.fill();
                  ctx.stroke();
                }
              }
            }
          }
          // Selected mesh vertex edit mode handles & wireframe
          if (st.mode === "advanced" && st.vertexEditMode && st.selectedNodeId) {
            const selMesh = frame.meshes.find((m) => m.nodeId === st.selectedNodeId);
            if (selMesh) {
              ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
              ctx.lineWidth = 1;
              ctx.beginPath();
              for (let i = 0; i < selMesh.indices.length; i += 3) {
                const a = selMesh.indices[i] * 2;
                const b = selMesh.indices[i + 1] * 2;
                const c = selMesh.indices[i + 2] * 2;
                const pa = sx([selMesh.vertices[a], selMesh.vertices[a + 1]]);
                const pb = sx([selMesh.vertices[b], selMesh.vertices[b + 1]]);
                const pc = sx([selMesh.vertices[c], selMesh.vertices[c + 1]]);
                ctx.moveTo(pa[0], pa[1]);
                ctx.lineTo(pb[0], pb[1]);
                ctx.lineTo(pc[0], pc[1]);
                ctx.closePath();
              }
              ctx.stroke();

              const selSet = new Set(st.selectedVertexIndices);
              const vCount = Math.floor(selMesh.vertices.length / 2);
              for (let vi = 0; vi < vCount; vi++) {
                const isVtxSel = selSet.has(vi);
                const p = sx([selMesh.vertices[vi * 2], selMesh.vertices[vi * 2 + 1]]);
                ctx.fillStyle = isVtxSel ? "#f59e0b" : "#38bdf8";
                ctx.strokeStyle = "#0c1117";
                ctx.lineWidth = 1.5;
                ctx.beginPath();
                ctx.arc(p[0], p[1], (isVtxSel ? 5 : 3.2) * dpr, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
              }
            }
          }

          // Active marquee box selection overlay
          const activeDrag = dragRef.current;
          if (activeDrag && activeDrag.kind === "marquee") {
            const pa = sx(activeDrag.startCanvasPt);
            const pb = sx(activeDrag.curCanvasPt);
            const rx = Math.min(pa[0], pb[0]);
            const ry = Math.min(pa[1], pb[1]);
            const rw = Math.abs(pb[0] - pa[0]);
            const rh = Math.abs(pb[1] - pa[1]);
            ctx.save();
            ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
            ctx.strokeStyle = "#38bdf8";
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4 * dpr, 3 * dpr]);
            ctx.fillRect(rx, ry, rw, rh);
            ctx.strokeRect(rx, ry, rw, rh);
            ctx.restore();
          }

          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const screenToCanvas = (clientX: number, clientY: number): Vec2 | null => {
    const container = containerRef.current;
    const frame = lastFrameRef.current;
    if (!container || !frame) return null;
    const rect = container.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    const mx = (clientX - rect.left) * dpr;
    const my = (clientY - rect.top) * dpr;
    const fit = Math.min(w / frame.width, h / frame.height);
    const effZoom = zoom * fit;
    return [
      (mx - pan[0] * dpr - w * 0.5) / effZoom + frame.width * 0.5,
      (my - pan[1] * dpr - h * 0.5) / effZoom + frame.height * 0.5,
    ];
  };

  const canvasToParentLocal = (pt: Vec2, nodeId: string): Vec2 => {
    const rt = runtimeRef.current;
    if (!rt) return pt;
    return rt.canvasToWarpLocal(pt, nodeId, lastOverridesRef.current);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (spaceDown || e.button === 1) {
      dragRef.current = { kind: "pan", startX: e.clientX, startY: e.clientY, origPan: [...pan] };
      setActiveDragKind("pan");
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    const pt = screenToCanvas(e.clientX, e.clientY);
    const frame = lastFrameRef.current;
    if (!pt || !frame || !project) return;

    const nextTx = (prefix: string) => `${prefix}_${++dragSeqRef.current}`;

    // 0. Advanced mode vertex edit: point-select, Shift toggle, drag, or marquee box-select
    if (mode === "advanced" && vertexEditMode && selectedId) {
      const selMesh = frame.meshes.find((m) => m.nodeId === selectedId);
      if (selMesh) {
        const container = containerRef.current;
        const rect = container?.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(1, Math.floor((rect?.width ?? frame.width) * dpr));
        const h = Math.max(1, Math.floor((rect?.height ?? frame.height) * dpr));
        const fit = Math.min(w / frame.width, h / frame.height);
        const effZoom = Math.max(1e-4, zoom * fit);
        const hitRadiusCanvas = (11 * dpr) / effZoom;

        const vCount = Math.floor(selMesh.vertices.length / 2);
        let hitIdx = -1;
        let bestDist = hitRadiusCanvas;
        for (let vi = 0; vi < vCount; vi++) {
          const dist = Math.hypot(
            pt[0] - selMesh.vertices[vi * 2],
            pt[1] - selMesh.vertices[vi * 2 + 1],
          );
          if (dist <= bestDist) {
            bestDist = dist;
            hitIdx = vi;
          }
        }

        if (hitIdx >= 0) {
          if (e.shiftKey) {
            const exists = selectedVertexIndices.includes(hitIdx);
            const nextSel = exists
              ? selectedVertexIndices.filter((i) => i !== hitIdx)
              : [...selectedVertexIndices, hitIdx];
            setSelectedVertexIndices(nextSel);
            return;
          }
          const activeIndices = selectedVertexIndices.includes(hitIdx)
            ? selectedVertexIndices
            : [hitIdx];
          if (!selectedVertexIndices.includes(hitIdx)) {
            setSelectedVertexIndices(activeIndices);
          }
          const startVerts: Record<number, Vec2> = {};
          for (const idx of activeIndices) {
            startVerts[idx] = [selMesh.vertices[idx * 2], selMesh.vertices[idx * 2 + 1]];
          }
          dragRef.current = {
            kind: "vertex",
            meshId: selMesh.nodeId,
            indices: activeIndices,
            startCanvasPt: pt,
            startVerts,
            txKey: nextTx("vertex"),
          };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          return;
        }

        dragRef.current = {
          kind: "marquee",
          meshId: selMesh.nodeId,
          startCanvasPt: pt,
          curCanvasPt: pt,
          additive: e.shiftKey,
        };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }
    }

    // 1. Advanced mode: hit-test editable WarpDeformer control points
    if (mode === "advanced" && selectedId) {
      const warp = frame.debugWarps.find((w) => w.nodeId === selectedId && !w.isVirtual);
      if (warp) {
        for (let i = 0; i < warp.controlPoints.length; i++) {
          const cp = warp.controlPoints[i];
          if (Math.hypot(pt[0] - cp[0], pt[1] - cp[1]) < 16) {
            dragRef.current = {
              kind: "warp",
              warpId: warp.nodeId,
              index: i,
              txKey: nextTx("warp"),
            };
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            return;
          }
        }
      }
    }

    // 2. Hit-test selected RotationDeformer pivot or ring handle
    if (selectedId) {
      const selRot = project.nodes.find(
        (n) => n.id === selectedId && n.type === "rotation_deformer",
      );
      if (selRot && selRot.type === "rotation_deformer") {
        const dist = Math.hypot(pt[0] - selRot.position[0], pt[1] - selRot.position[1]);
        if (dist < 16) {
          dragRef.current = {
            kind: "rot_pos",
            nodeId: selRot.id,
            txKey: nextTx("rot_pos"),
          };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          return;
        }
        if (Math.abs(dist - ROT_RING_RADIUS_CANVAS) < 14) {
          dragRef.current = {
            kind: "rot_angle",
            nodeId: selRot.id,
            center: [selRot.position[0], selRot.position[1]],
            startAngleRad: Math.atan2(pt[1] - selRot.position[1], pt[0] - selRot.position[0]),
            origRotationDeg: selRot.rotation,
            txKey: nextTx("rot_angle"),
          };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          return;
        }
      }
    }

    // 3. Hit-test selected mesh pivot crosshair
    if (selectedId) {
      const selMesh = frame.meshes.find((m) => m.nodeId === selectedId);
      if (selMesh && Math.hypot(pt[0] - selMesh.pivotCanvas[0], pt[1] - selMesh.pivotCanvas[1]) < 18) {
        dragRef.current = {
          kind: "pivot",
          nodeId: selectedId,
          txKey: nextTx("pivot"),
        };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        return;
      }
    }

    // 4. Hit-test & drag rig mesh (prefer currently selected mesh to avoid stealing focus)
    let targetMeshId: string | null = null;
    if (selectedId) {
      const selMesh = frame.meshes.find((m) => m.nodeId === selectedId);
      if (selMesh && hitTestMesh(selMesh, pt)) {
        targetMeshId = selMesh.nodeId;
      }
    }
    if (!targetMeshId) {
      const sortedMeshes = [...frame.meshes].sort((a, b) => b.drawOrder - a.drawOrder);
      for (const m of sortedMeshes) {
        if (hitTestMesh(m, pt)) {
          targetMeshId = m.nodeId;
          setSelectedNode(m.nodeId);
          break;
        }
      }
    }
    if (targetMeshId) {
      const targetNode = project.nodes.find(
        (n) => n.id === targetMeshId && n.type === "mesh",
      );
      if (targetNode && targetNode.type === "mesh") {
        dragRef.current = {
          kind: "mesh_pos",
          nodeId: targetNode.id,
          startLocalPt: canvasToParentLocal(pt, targetNode.id),
          startClientX: e.clientX,
          startClientY: e.clientY,
          origPosition: [...targetNode.position],
          moved: false,
          txKey: nextTx("mesh_pos"),
        };
        setActiveDragKind("mesh_pos");
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const container = containerRef.current;
    const mouseDriver = mouseDriverRef.current;
    if (container && mouseDriver) {
      const rect = container.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
      mouseDriver.setNormalizedTarget(nx, ny);
    }

    const drag = dragRef.current;
    if (!drag || !project) return;

    if (drag.kind === "pan") {
      setPan([drag.origPan[0] + (e.clientX - drag.startX), drag.origPan[1] + (e.clientY - drag.startY)]);
      return;
    }

    const pt = screenToCanvas(e.clientX, e.clientY);
    if (!pt) return;

    if (drag.kind === "pivot") {
      const node = project.nodes.find((n) => n.id === drag.nodeId);
      if (!node || node.type !== "mesh") return;
      const asset = project.assets[node.assetId];
      if (!asset) return;
      const nx = Math.max(0, Math.min(1, (pt[0] - node.position[0]) / asset.width));
      const ny = Math.max(0, Math.min(1, (pt[1] - node.position[1]) / asset.height));
      commitOps(
        [{ op: "set_pivot", nodeId: node.id, pivot: [Number(nx.toFixed(3)), Number(ny.toFixed(3))] }],
        "已更新锚点",
        drag.txKey,
      );
    } else if (drag.kind === "mesh_pos") {
      if (
        !drag.moved &&
        Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY) < 3
      ) {
        return;
      }
      drag.moved = true;
      const curLocal = canvasToParentLocal(pt, drag.nodeId);
      commitOps(
        [
          {
            op: "set_transform",
            nodeId: drag.nodeId,
            position: [
              Math.round((drag.origPosition[0] + (curLocal[0] - drag.startLocalPt[0])) * 100) / 100,
              Math.round((drag.origPosition[1] + (curLocal[1] - drag.startLocalPt[1])) * 100) / 100,
            ],
          },
        ],
        "已移动部件位置",
        drag.txKey,
      );
    } else if (drag.kind === "warp") {
      updateWarpControlPoint(drag.warpId, drag.index, pt, drag.txKey);
    } else if (drag.kind === "vertex") {
      const dx = pt[0] - drag.startCanvasPt[0];
      const dy = pt[1] - drag.startCanvasPt[1];
      const updates = drag.indices.map((index) => ({
        index,
        canvasPt: [drag.startVerts[index][0] + dx, drag.startVerts[index][1] + dy] as Vec2,
      }));
      updateMeshVertexDeltas(drag.meshId, updates, drag.txKey);
    } else if (drag.kind === "marquee") {
      drag.curCanvasPt = pt;
    } else if (drag.kind === "rot_pos") {
      commitOps(
        [
          {
            op: "set_transform",
            nodeId: drag.nodeId,
            position: [Math.round(pt[0] * 100) / 100, Math.round(pt[1] * 100) / 100],
          },
        ],
        "已移动旋转中心",
        drag.txKey,
      );
    } else if (drag.kind === "rot_angle") {
      const curAngle = Math.atan2(pt[1] - drag.center[1], pt[0] - drag.center[0]);
      let deltaDeg = ((curAngle - drag.startAngleRad) * 180) / Math.PI;
      if (deltaDeg > 180) deltaDeg -= 360;
      if (deltaDeg < -180) deltaDeg += 360;
      const nextRot = Math.round((drag.origRotationDeg + deltaDeg) * 10) / 10;
      commitOps(
        [{ op: "set_transform", nodeId: drag.nodeId, rotation: nextRot }],
        "已调整旋转角度",
        drag.txKey,
      );
    }
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    if (drag && drag.kind === "marquee") {
      const minX = Math.min(drag.startCanvasPt[0], drag.curCanvasPt[0]);
      const maxX = Math.max(drag.startCanvasPt[0], drag.curCanvasPt[0]);
      const minY = Math.min(drag.startCanvasPt[1], drag.curCanvasPt[1]);
      const maxY = Math.max(drag.startCanvasPt[1], drag.curCanvasPt[1]);
      if (Math.hypot(maxX - minX, maxY - minY) < 3) {
        if (!drag.additive) clearSelectedVertices();
      } else {
        const selMesh = lastFrameRef.current?.meshes.find((m) => m.nodeId === drag.meshId);
        if (selMesh) {
          const hits: number[] = [];
          const vCount = Math.floor(selMesh.vertices.length / 2);
          for (let vi = 0; vi < vCount; vi++) {
            const vx = selMesh.vertices[vi * 2];
            const vy = selMesh.vertices[vi * 2 + 1];
            if (vx >= minX && vx <= maxX && vy >= minY && vy <= maxY) {
              hits.push(vi);
            }
          }
          setSelectedVertexIndices(
            drag.additive ? [...selectedVertexIndices, ...hits] : hits,
          );
        }
      }
    }
    dragRef.current = null;
    setActiveDragKind(null);
    endTransaction();
  };

  const selectedIsMesh =
    !!selectedId && !!project?.nodes.some((n) => n.id === selectedId && n.type === "mesh");

  return (
    <div
      ref={containerRef}
      className="stage-checker relative min-w-0 flex-1 overflow-hidden select-none"
      style={{
        cursor:
          spaceDown || activeDragKind === "pan"
            ? "grab"
            : activeDragKind === "mesh_pos"
              ? "move"
              : "default",
      }}
      onWheel={(e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        setZoom((z) => Math.max(0.35, Math.min(3.5, Number((z * factor).toFixed(3)))));
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      <canvas ref={glCanvasRef} className="absolute inset-0 h-full w-full" />
      <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {!project && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
          <div className="text-base font-medium text-[#eceff4]">尚未加载工程</div>
          <div className="max-w-md text-xs text-[#8f98a8]">
            点击上方「示例立绘」「导入 PSD」「导入 PNG」或「打开工程文件」即可直接预览与绑定。
          </div>
          <button
            type="button"
            className="rounded bg-[#38bdf8] px-3 py-1.5 text-xs font-semibold text-[#0c1117] hover:bg-[#5ccbfa] cursor-pointer"
            onClick={() => void loadDemoProject()}
          >
            载入示例立绘（13 图层）
          </button>
        </div>
      )}

      {webcamTracking && webcamStream && (
        <div
          className="absolute right-3 top-3 overflow-hidden rounded-md border border-[#2e333d] bg-[#141619]/90 shadow-lg"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#2e333d] px-2 py-1 text-[10px]">
            <span className="text-[#c8cfd9]">
              {webcamMode === "mediapipe" ? "高精度面捕" : "基础追踪"}
            </span>
            <button
              type="button"
              className="rounded border border-[#2e333d] bg-[#252931] px-1.5 py-0.5 text-[10px] text-[#8f98a8] hover:border-[#38bdf8] hover:text-[#eceff4] cursor-pointer"
              onClick={() => setWebcamPreviewCollapsed((v) => !v)}
            >
              {webcamPreviewCollapsed ? "展开预览" : "收起预览"}
            </button>
          </div>
          {!webcamPreviewCollapsed && (
            <video
              ref={webcamPreviewRef}
              muted
              playsInline
              className="block h-[120px] w-[160px] object-cover"
              style={{ transform: "scaleX(-1)" }}
            />
          )}
        </div>
      )}

      <div className="pointer-events-none absolute left-3 bottom-3 flex items-center gap-2 rounded bg-[#141619]/85 px-2.5 py-1 text-[11px] text-[#8f98a8] tabular-nums">
        <span>缩放 {Math.round(zoom * 100)}%</span>
        {mode === "advanced" && vertexEditMode && selectedIsMesh ? (
          <span className="text-[#38bdf8]">
            点选 / Shift 加选 / 框选顶点拖拽精修 · 已选 {selectedVertexIndices.length} · 按 Esc 退出
          </span>
        ) : (
          <>
            <span>滚轮缩放 · 空格拖拽平移 · 拖拽部件移动（方向键微调）</span>
            {selectedId && <span className="text-[#f59e0b]">拖拽橙色准星改锚点</span>}
          </>
        )}
        {mode === "advanced" && selectedIsMesh && (
          <button
            type="button"
            className={`pointer-events-auto rounded border px-1.5 py-0.5 text-[10px] cursor-pointer ${
              vertexEditMode
                ? "border-[#f59e0b] bg-[#f59e0b]/20 text-[#f59e0b]"
                : "border-[#2e333d] bg-[#252931] text-[#38bdf8] hover:border-[#38bdf8]"
            }`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setVertexEditMode(!vertexEditMode)}
          >
            {vertexEditMode ? "退出顶点精修" : "顶点精修"}
          </button>
        )}
        <button
          type="button"
          className="pointer-events-auto rounded border border-[#2e333d] bg-[#252931] px-1.5 py-0.5 text-[10px] text-[#eceff4] hover:border-[#38bdf8] cursor-pointer"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => {
            setZoom(1);
            setPan([0, 0]);
          }}
        >
          重置视图
        </button>
      </div>
    </div>
  );
}
