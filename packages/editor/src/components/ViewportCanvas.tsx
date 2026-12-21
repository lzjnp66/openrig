import { useEffect, useRef, useState } from "react";
import { EvaluatedFrame, RigRuntime } from "@openrig/core";
import { getBuiltinModifierPlugins } from "@openrig/modifiers";
import { WebGL2RigRenderer } from "@openrig/renderer-webgl/renderer";
import { Vec2 } from "@openrig/spec";
import { useEditorStore } from "../store/editorStore.js";

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

export function ViewportCanvas() {
  const containerRef = useRef<HTMLDivElement>(null);
  const glCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const runtimeRef = useRef<RigRuntime | null>(null);
  const rendererRef = useRef<WebGL2RigRenderer | null>(null);
  const lastFrameRef = useRef<EvaluatedFrame | null>(null);
  const gazeRef = useRef({ targetX: 0, targetY: 0, curX: 0, curY: 0 });
  const dragRef = useRef<
    | { kind: "pan"; startX: number; startY: number; origPan: Vec2 }
    | { kind: "pivot"; nodeId: string }
    | { kind: "warp"; warpId: string; index: number }
    | null
  >(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Vec2>([0, 0]);
  const [spaceDown, setSpaceDown] = useState(false);

  const project = useEditorStore((s) => s.project);
  const assetUrls = useEditorStore((s) => s.assetUrls);
  const selectedId = useEditorStore((s) => s.selectedNodeId);
  const mode = useEditorStore((s) => s.mode);
  const showWireframe = useEditorStore((s) => s.showWireframe);
  const commitOps = useEditorStore((s) => s.commitOps);

  const viewRef = useRef({ zoom: 1, pan: [0, 0] as Vec2 });
  viewRef.current = { zoom, pan };

  // Initialize renderer once
  useEffect(() => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    const renderer = new WebGL2RigRenderer(canvas);
    rendererRef.current = renderer;
    return () => {
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Sync project into RigRuntime & upload textures
  useEffect(() => {
    if (!project || !rendererRef.current) return;
    if (!runtimeRef.current) {
      runtimeRef.current = new RigRuntime(project, getBuiltinModifierPlugins());
    } else {
      runtimeRef.current.setProject(project);
    }
  }, [project]);

  useEffect(() => {
    const renderer = rendererRef.current;
    if (!renderer) return;
    let cancelled = false;
    Promise.all(
      Object.entries(assetUrls).map(async ([id, url]) => {
        const img = await loadImage(url);
        if (!cancelled) renderer.uploadTexture(id, img);
      }),
    ).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [assetUrls]);

  // Keyboard shortcuts (Space for pan)
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && (e.target as HTMLElement)?.tagName !== "INPUT") {
        setSpaceDown(true);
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
        const g = gazeRef.current;
        if (!st.mouseTracking) {
          g.targetX = 0;
          g.targetY = 0;
        }
        g.curX += (g.targetX - g.curX) * Math.min(1, dt * 8);
        g.curY += (g.targetY - g.curY) * Math.min(1, dt * 8);

        const overrides: Record<string, number> = { ...st.paramOverrides };
        if (st.mouseTracking && !("ParamAngleX" in overrides)) overrides.ParamAngleX = g.curX;
        if (st.mouseTracking && !("ParamAngleY" in overrides)) overrides.ParamAngleY = g.curY;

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

          // Selected mesh amber pivot crosshair
          if (st.selectedNodeId) {
            const selMesh = frame.meshes.find((m) => m.nodeId === st.selectedNodeId);
            if (selMesh) {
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

  const handlePointerDown = (e: React.PointerEvent) => {
    if (spaceDown || e.button === 1) {
      dragRef.current = { kind: "pan", startX: e.clientX, startY: e.clientY, origPan: [...pan] };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    const pt = screenToCanvas(e.clientX, e.clientY);
    const frame = lastFrameRef.current;
    if (!pt || !frame || !project) return;

    // Advanced mode: hit-test editable WarpDeformer control points
    if (mode === "advanced" && selectedId) {
      const warp = frame.debugWarps.find((w) => w.nodeId === selectedId && !w.isVirtual);
      if (warp) {
        for (let i = 0; i < warp.controlPoints.length; i++) {
          const cp = warp.controlPoints[i];
          if (Math.hypot(pt[0] - cp[0], pt[1] - cp[1]) < 16) {
            dragRef.current = { kind: "warp", warpId: warp.nodeId, index: i };
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
            return;
          }
        }
      }
    }

    // Hit-test selected layer's pivot crosshair
    if (selectedId) {
      const selMesh = frame.meshes.find((m) => m.nodeId === selectedId);
      if (selMesh && Math.hypot(pt[0] - selMesh.pivotCanvas[0], pt[1] - selMesh.pivotCanvas[1]) < 18) {
        dragRef.current = { kind: "pivot", nodeId: selectedId };
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const container = containerRef.current;
    if (container) {
      const rect = container.getBoundingClientRect();
      gazeRef.current.targetX = Math.max(-30, Math.min(30, (((e.clientX - rect.left) / rect.width) * 2 - 1) * 30));
      gazeRef.current.targetY = Math.max(-30, Math.min(30, (((e.clientY - rect.top) / rect.height) * 2 - 1) * 30));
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
      commitOps([{ op: "set_pivot", nodeId: node.id, pivot: [Number(nx.toFixed(3)), Number(ny.toFixed(3))] }], "已更新锚点");
    } else if (drag.kind === "warp") {
      const node = project.nodes.find((n) => n.id === drag.warpId);
      if (!node || node.type !== "warp_deformer") return;
      const pts = node.controlPoints.map((p) => [p[0], p[1]] as Vec2);
      pts[drag.index] = [Number(pt[0].toFixed(1)), Number(pt[1].toFixed(1))];
      commitOps([{ op: "upsert_node", node: { ...node, controlPoints: pts } }], "已调整变形笼控制点");
    }
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div
      ref={containerRef}
      className="stage-checker relative min-w-0 flex-1 overflow-hidden select-none"
      style={{ cursor: spaceDown ? "grab" : "default" }}
      onWheel={(e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        setZoom((z) => Math.max(0.35, Math.min(3.5, Number((z * factor).toFixed(3)))));
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
    >
      <canvas ref={glCanvasRef} className="absolute inset-0 h-full w-full" />
      <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />

      {!project && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
          <div className="text-base font-medium text-[#eceff4]">尚未加载工程</div>
          <div className="max-w-md text-xs text-[#8f98a8]">
            点击左上角「导入 PSD」即可直接在浏览器里拆层预览；或运行命令行
            <code className="mx-1 rounded bg-[#252931] px-1.5 py-0.5 text-[#38bdf8]">
              openrig demo ./tmp-demo && openrig studio ./tmp-demo
            </code>
            启动 13 层内置演示立绘与 Agent 实时同步工作台。
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute left-3 bottom-3 flex items-center gap-2 rounded bg-[#141619]/80 px-2.5 py-1 text-[11px] text-[#8f98a8] tabular-nums">
        <span>缩放 {Math.round(zoom * 100)}%</span>
        <span>滚轮缩放 · 空格拖拽平移</span>
        {selectedId && <span className="text-[#f59e0b]">拖拽橙色准星改锚点</span>}
      </div>
    </div>
  );
}
