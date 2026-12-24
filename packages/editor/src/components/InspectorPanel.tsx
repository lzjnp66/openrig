import { useRef, useState } from "react";
import {
  evaluateCurve,
  getMeshVertexCount,
  KEYFORM_CURVE_PRESETS,
} from "@openrig/core";
import {
  Color4,
  CubicBezierCurve,
  DEFAULT_MULTIPLY_COLOR,
  DEFAULT_SCREEN_COLOR,
  KeyformBinding,
  KeyformCurve,
  KeyformCurvePreset,
  KeyformProperty,
  KeyformValue,
  MeshNode,
  OpenRigProject,
  SmartModifier,
  Vec2,
} from "@openrig/spec";
import { useEditorStore } from "../store/editorStore.js";

function toHexByte(v: number): string {
  return Math.max(0, Math.min(255, Math.round(v * 255)))
    .toString(16)
    .padStart(2, "0");
}

function color4ToHex(c: Color4): string {
  return `#${toHexByte(c[0])}${toHexByte(c[1])}${toHexByte(c[2])}`;
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "");
  if (clean.length !== 6) return [1, 1, 1];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return [1, 1, 1];
  return [
    Math.round((r / 255) * 1000) / 1000,
    Math.round((g / 255) * 1000) / 1000,
    Math.round((b / 255) * 1000) / 1000,
  ];
}

function isNonDefaultColor(c: Color4 | undefined, def: Color4): boolean {
  if (!c) return false;
  return c.some((v, i) => Math.abs(v - def[i]) > 1e-3);
}

const CURVE_LABELS: Record<KeyformCurvePreset, string> = {
  linear: "线性",
  ease_in: "缓入",
  ease_out: "缓出",
  ease_in_out: "缓入缓出",
  step: "阶跃",
};

const KEYFORM_PROP_LABELS: Record<KeyformProperty, string> = {
  position: "位置",
  rotation: "旋转",
  scale: "缩放",
  opacity: "不透明度",
  drawOrder: "图层顺序",
  warp_deltas: "弯曲变形",
  vertex_deltas: "顶点偏移",
  multiplyColor: "正片叠底色",
  screenColor: "滤色提亮",
};

function curveBadgeLabel(curve?: KeyformCurve): string | null {
  if (!curve || curve === "linear") return null;
  if (typeof curve === "string") return CURVE_LABELS[curve];
  return "贝塞尔";
}

function KeyformCurveEditor({
  curve,
  onChange,
  onCommitEnd,
  txKey,
}: {
  curve?: KeyformCurve;
  onChange: (next: KeyformCurve | undefined, transactionKey?: string) => void;
  onCommitEnd: () => void;
  txKey: string;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragHandleRef = useRef<1 | 2 | null>(null);

  const modeValue = Array.isArray(curve)
    ? "custom"
    : (curve ?? "linear");

  const activeBezier: CubicBezierCurve | null = Array.isArray(curve)
    ? curve
    : curve && curve !== "linear" && curve !== "step"
      ? KEYFORM_CURVE_PRESETS[curve]
      : null;

  const plotX0 = 16;
  const plotW = 108;
  const plotY0 = 80;
  const plotH = 60;
  const px = (x: number) => plotX0 + x * plotW;
  const py = (y: number) => Math.max(4, Math.min(96, plotY0 - y * plotH));

  const samples: string[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const y = evaluateCurve(t, curve);
    samples.push(`${px(t).toFixed(1)},${py(y).toFixed(1)}`);
  }

  const updateFromPointer = (clientX: number, clientY: number, handle: 1 | 2) => {
    const svg = svgRef.current;
    if (!svg || !activeBezier) return;
    const rect = svg.getBoundingClientRect();
    const sx = ((clientX - rect.left) / Math.max(1, rect.width)) * 140;
    const sy = ((clientY - rect.top) / Math.max(1, rect.height)) * 100;
    const nx = Math.max(0, Math.min(1, (sx - plotX0) / plotW));
    const ny = Math.max(-0.5, Math.min(1.5, (plotY0 - sy) / plotH));
    const rx = Math.round(nx * 100) / 100;
    const ry = Math.round(ny * 100) / 100;
    const next: CubicBezierCurve =
      handle === 1
        ? [rx, ry, activeBezier[2], activeBezier[3]]
        : [activeBezier[0], activeBezier[1], rx, ry];
    onChange(next, txKey);
  };

  return (
    <div className="space-y-1.5 rounded border border-[#2e333d] bg-[#14171c] p-1.5">
      <div className="flex items-center justify-between gap-1 text-[10px]">
        <span className="text-[#8f98a8]">插值曲线</span>
        <select
          className="well-control rounded px-1 py-0.5 text-[10px]"
          value={modeValue}
          onChange={(e) => {
            const v = e.target.value;
            if (v === "linear") onChange(undefined);
            else if (v === "custom") {
              onChange(activeBezier ? [...activeBezier] : [0.25, 0.1, 0.25, 1]);
            } else {
              onChange(v as KeyformCurvePreset);
            }
          }}
        >
          <option value="linear">线性</option>
          <option value="ease_in">缓入</option>
          <option value="ease_out">缓出</option>
          <option value="ease_in_out">缓入缓出</option>
          <option value="step">阶跃</option>
          <option value="custom">自定义贝塞尔</option>
        </select>
      </div>

      <svg
        ref={svgRef}
        viewBox="0 0 140 100"
        className="h-24 w-full rounded border border-[#262b33] bg-[#0f1216] touch-none"
        onPointerMove={(e) => {
          if (dragHandleRef.current) {
            updateFromPointer(e.clientX, e.clientY, dragHandleRef.current);
          }
        }}
        onPointerUp={() => {
          if (dragHandleRef.current) {
            dragHandleRef.current = null;
            onCommitEnd();
          }
        }}
        onPointerCancel={() => {
          if (dragHandleRef.current) {
            dragHandleRef.current = null;
            onCommitEnd();
          }
        }}
      >
        <rect
          x={plotX0}
          y={plotY0 - plotH}
          width={plotW}
          height={plotH}
          fill="none"
          stroke="#262b33"
          strokeWidth={1}
        />
        <line
          x1={px(0)}
          y1={py(0)}
          x2={px(1)}
          y2={py(1)}
          stroke="#2e333d"
          strokeDasharray="3 3"
          strokeWidth={1}
        />
        <polyline
          fill="none"
          stroke="#38bdf8"
          strokeWidth={2}
          points={samples.join(" ")}
        />
        {activeBezier && (
          <>
            <line
              x1={px(0)}
              y1={py(0)}
              x2={px(activeBezier[0])}
              y2={py(activeBezier[1])}
              stroke="#f59e0b"
              strokeOpacity={0.65}
              strokeWidth={1}
            />
            <line
              x1={px(1)}
              y1={py(1)}
              x2={px(activeBezier[2])}
              y2={py(activeBezier[3])}
              stroke="#f59e0b"
              strokeOpacity={0.65}
              strokeWidth={1}
            />
            <circle
              cx={px(activeBezier[0])}
              cy={py(activeBezier[1])}
              r={5}
              fill="#f59e0b"
              stroke="#0c1117"
              strokeWidth={1.2}
              className="cursor-grab"
              onPointerDown={(e) => {
                e.stopPropagation();
                dragHandleRef.current = 1;
                svgRef.current?.setPointerCapture(e.pointerId);
              }}
            />
            <circle
              cx={px(activeBezier[2])}
              cy={py(activeBezier[3])}
              r={5}
              fill="#f59e0b"
              stroke="#0c1117"
              strokeWidth={1.2}
              className="cursor-grab"
              onPointerDown={(e) => {
                e.stopPropagation();
                dragHandleRef.current = 2;
                svgRef.current?.setPointerCapture(e.pointerId);
              }}
            />
          </>
        )}
      </svg>

      {activeBezier && (
        <div className="grid grid-cols-4 gap-1 text-[10px]">
          {(["起点X", "起点Y", "终点X", "终点Y"] as const).map((label, idx) => (
            <label key={label} className="space-y-0.5">
              <span className="text-[9px] text-[#8f98a8]">{label}</span>
              <input
                type="number"
                step={0.05}
                min={idx === 0 || idx === 2 ? 0 : -0.5}
                max={idx === 0 || idx === 2 ? 1 : 1.5}
                className="well-control w-full rounded px-1 py-0.5 tabular-nums"
                value={activeBezier[idx]}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isFinite(val)) return;
                  const next: CubicBezierCurve = [...activeBezier] as CubicBezierCurve;
                  next[idx] = val;
                  onChange(next, txKey);
                }}
                onBlur={onCommitEnd}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

const MODIFIER_LABELS: Record<SmartModifier["type"], string> = {
  breath: "呼吸起伏",
  blink: "自动眨眼",
  hair_sway: "发丝柔体飘动",
  head_parallax: "伪 2.5D 视线视差",
  lip_sync: "口型同步",
};

function TargetChipSelector({
  label,
  selectedIds,
  candidates,
  onChange,
}: {
  label: string;
  selectedIds: string[];
  candidates: Array<{ id: string; name: string }>;
  onChange: (nextIds: string[]) => void;
}) {
  const [pickId, setPickId] = useState("");
  const available = candidates.filter((c) => !selectedIds.includes(c.id));
  const nameMap = new Map(candidates.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-1">
      <div className="text-[10px] text-[#8f98a8]">{label}</div>
      <div className="flex flex-wrap gap-1">
        {selectedIds.map((id) => (
          <span
            key={id}
            className="inline-flex items-center gap-1 rounded border border-[#2e333d] bg-[#22262e] px-1.5 py-0.5 text-[10px] text-[#c8cfd9]"
          >
            <span className="max-w-[96px] truncate">{nameMap.get(id) ?? id}</span>
            <button
              type="button"
              className="text-[#8f98a8] hover:text-rose-400 cursor-pointer"
              onClick={() => onChange(selectedIds.filter((x) => x !== id))}
            >
              ×
            </button>
          </span>
        ))}
        {available.length > 0 && (
          <select
            className="well-control rounded px-1 py-0.5 text-[10px]"
            value={pickId}
            onChange={(e) => {
              const v = e.target.value;
              if (v) {
                onChange([...selectedIds, v]);
                setPickId("");
              }
            }}
          >
            <option value="">+ 目标</option>
            {available.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}

function formatKeyformValue(val: KeyformValue): string {
  if (typeof val === "number") return val.toFixed(2);
  if (val.length === 2 && typeof val[0] === "number") {
    return `[${(val as Vec2)[0].toFixed(1)}, ${(val as Vec2)[1].toFixed(1)}]`;
  }
  if (val.length === 4 && typeof val[0] === "number") {
    const c = val as [number, number, number, number];
    return `色值(${c[0].toFixed(2)}, ${c[1].toFixed(2)}, ${c[2].toFixed(2)}, ${c[3].toFixed(2)})`;
  }
  return `${(val as Vec2[]).length} 控制点偏移`;
}

function getActiveCoords(
  project: OpenRigProject,
  paramOverrides: Record<string, number>,
): Record<string, number> {
  const coords: Record<string, number> = {};
  for (const p of project.parameters) {
    if (p.id in paramOverrides && Math.abs(paramOverrides[p.id] - p.default) > 1e-6) {
      coords[p.id] = Math.round(paramOverrides[p.id] * 100) / 100;
    }
  }
  if (Object.keys(coords).length === 0 && project.parameters.length > 0) {
    const first = project.parameters[0];
    coords[first.id] = first.default;
  }
  return coords;
}

export function InspectorPanel() {
  const [newModType, setNewModType] = useState<SmartModifier["type"]>("lip_sync");
  const [addingParam, setAddingParam] = useState(false);
  const [paramId, setParamId] = useState("ParamCustom");
  const [paramName, setParamName] = useState("自定义参数");
  const [paramMin, setParamMin] = useState(-1);
  const [paramMax, setParamMax] = useState(1);
  const [paramDef, setParamDef] = useState(0);

  const [contourDensity, setContourDensity] = useState(8);
  const [synthProp, setSynthProp] = useState<KeyformProperty>("position");
  const [synthParamX, setSynthParamX] = useState("ParamAngleX");
  const [synthParamY, setSynthParamY] = useState("ParamAngleY");
  const [synthParamZ, setSynthParamZ] = useState("");
  const [expandedKfId, setExpandedKfId] = useState<string | null>(null);

  const [glueMeshA, setGlueMeshA] = useState("");
  const [glueMeshB, setGlueMeshB] = useState("");
  const [glueDist, setGlueDist] = useState(8);

  const project = useEditorStore((s) => s.project);
  const selectedId = useEditorStore((s) => s.selectedNodeId);
  const mode = useEditorStore((s) => s.mode);
  const showWireframe = useEditorStore((s) => s.showWireframe);
  const vertexEditMode = useEditorStore((s) => s.vertexEditMode);
  const selectedVertexIndices = useEditorStore((s) => s.selectedVertexIndices);
  const paramOverrides = useEditorStore((s) => s.paramOverrides);
  const commitOps = useEditorStore((s) => s.commitOps);
  const endTransaction = useEditorStore((s) => s.endTransaction);
  const bake = useEditorStore((s) => s.bake);
  const setShowWireframe = useEditorStore((s) => s.setShowWireframe);
  const setVertexEditMode = useEditorStore((s) => s.setVertexEditMode);
  const resetSelectedVertexDeltas = useEditorStore((s) => s.resetSelectedVertexDeltas);
  const setNodeTint = useEditorStore((s) => s.setNodeTint);
  const setParamOverride = useEditorStore((s) => s.setParamOverride);
  const addParameter = useEditorStore((s) => s.addParameter);
  const removeParameter = useEditorStore((s) => s.removeParameter);
  const addModifier = useEditorStore((s) => s.addModifier);
  const removeModifier = useEditorStore((s) => s.removeModifier);
  const recordKeyform = useEditorStore((s) => s.recordKeyform);
  const deleteKeyform = useEditorStore((s) => s.deleteKeyform);
  const updateKeyformCurve = useEditorStore((s) => s.updateKeyformCurve);
  const updateKeyformValue = useEditorStore((s) => s.updateKeyformValue);
  const synthesizeCorners = useEditorStore((s) => s.synthesizeCorners);
  const synthesizeMultiAxisCorners = useEditorStore((s) => s.synthesizeMultiAxisCorners);
  const createAutoGlue = useEditorStore((s) => s.createAutoGlue);
  const removeGlue = useEditorStore((s) => s.removeGlue);
  const regenerateContourMesh = useEditorStore((s) => s.regenerateContourMesh);

  if (!project) {
    return (
      <aside className="panel-surface w-[320px] shrink-0 border-l p-3 text-xs text-[#8f98a8]">
        加载工程后可在此调整语义积木、网格与关键形参数。
      </aside>
    );
  }

  const paramNameMap = new Map(project.parameters.map((p) => [p.id, p.name]));
  const selected = project.nodes.find((n) => n.id === selectedId);
  const meshes = project.nodes.filter((n): n is MeshNode => n.type === "mesh");
  const meshCandidates = meshes.map((m) => ({ id: m.id, name: m.name }));
  const headCandidates = project.nodes
    .filter((n) => n.type === "mesh" || n.type === "rotation_deformer")
    .map((n) => ({ id: n.id, name: n.name }));

  const updateMod = (mod: SmartModifier, txKey?: string) => {
    commitOps([{ op: "upsert_modifier", modifier: mod }], `已调整 ${MODIFIER_LABELS[mod.type]}`, txKey);
  };

  const nodeKeyforms = selected
    ? project.keyforms.filter((kf) => kf.targetId === selected.id)
    : [];

  const jumpToKeyform = (kf: KeyformBinding) => {
    for (const [k, v] of Object.entries(kf.coords)) {
      setParamOverride(k, v);
    }
  };

  const effGlueA = glueMeshA && meshes.some((m) => m.id === glueMeshA) ? glueMeshA : (meshes[0]?.id ?? "");
  const effGlueB =
    glueMeshB && meshes.some((m) => m.id === glueMeshB) && glueMeshB !== effGlueA
      ? glueMeshB
      : (meshes.find((m) => m.id !== effGlueA)?.id ?? "");

  return (
    <aside className="panel-surface studio-scroll flex w-[320px] shrink-0 flex-col overflow-y-auto border-l">
      <div className="border-b border-[#2e333d] px-3 py-2 text-xs font-semibold text-[#eceff4]">
        {mode === "beginner" ? "语义积木修改器" : "参数与高级精修"}
      </div>

      {mode === "advanced" && (
        <section className="space-y-2.5 border-b border-[#2e333d] p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#eceff4]">显示三角网格线框</span>
            <input
              type="checkbox"
              checked={showWireframe}
              onChange={(e) => setShowWireframe(e.target.checked)}
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-medium text-[#eceff4]">驱动参数 ({project.parameters.length})</span>
            <button
              type="button"
              className="well-control rounded px-2 py-0.5 text-[11px] text-[#38bdf8] cursor-pointer"
              onClick={() => setAddingParam((v) => !v)}
            >
              + 参数
            </button>
          </div>

          {addingParam && (
            <div className="space-y-1.5 rounded border border-[#2e333d] bg-[#171a1f] p-2 text-[11px]">
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  placeholder="参数标识"
                  value={paramId}
                  onChange={(e) => setParamId(e.target.value)}
                  className="well-control rounded px-1.5 py-1"
                />
                <input
                  type="text"
                  placeholder="显示名称"
                  value={paramName}
                  onChange={(e) => setParamName(e.target.value)}
                  className="well-control rounded px-1.5 py-1"
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <label className="space-y-0.5">
                  <span className="text-[10px] text-[#8f98a8]">最小</span>
                  <input
                    type="number"
                    value={paramMin}
                    onChange={(e) => setParamMin(Number(e.target.value))}
                    className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-[#8f98a8]">默认</span>
                  <input
                    type="number"
                    value={paramDef}
                    onChange={(e) => setParamDef(Number(e.target.value))}
                    className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-[#8f98a8]">最大</span>
                  <input
                    type="number"
                    value={paramMax}
                    onChange={(e) => setParamMax(Number(e.target.value))}
                    className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                  />
                </label>
              </div>
              <div className="flex justify-end gap-1">
                <button
                  type="button"
                  onClick={() => setAddingParam(false)}
                  className="well-control rounded px-2 py-0.5 cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!paramId.trim() || !paramName.trim() || paramMin >= paramMax) return;
                    const clampedDef = Math.max(paramMin, Math.min(paramMax, paramDef));
                    addParameter({
                      id: paramId.trim(),
                      name: paramName.trim(),
                      min: paramMin,
                      max: paramMax,
                      default: clampedDef,
                      group: "自定义",
                    });
                    setAddingParam(false);
                  }}
                  className="rounded bg-[#38bdf8] px-2 py-0.5 font-semibold text-[#0c1117] cursor-pointer"
                >
                  确认添加
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2 pt-1">
            {project.parameters.map((p) => {
              const val = paramOverrides[p.id] ?? p.default;
              return (
                <div key={p.id} className="space-y-0.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="truncate text-[#c8cfd9]" title={p.id}>
                      {p.name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="tabular-nums text-[#8f98a8]">{val.toFixed(2)}</span>
                      <button
                        type="button"
                        title="重置为默认值"
                        className="text-[10px] text-[#8f98a8] hover:text-[#38bdf8] cursor-pointer"
                        onClick={() => setParamOverride(p.id, p.default)}
                      >
                        ↺
                      </button>
                      <button
                        type="button"
                        title={`删除参数 ${p.id}`}
                        className="text-[11px] text-[#8f98a8] hover:text-rose-400 cursor-pointer"
                        onClick={() => removeParameter(p.id)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                  <input
                    type="range"
                    className="w-full"
                    min={p.min}
                    max={p.max}
                    step={(p.max - p.min) / 100}
                    value={val}
                    onChange={(e) => setParamOverride(p.id, Number(e.target.value))}
                  />
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="space-y-2.5 border-b border-[#2e333d] p-3">
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-xs font-medium text-[#eceff4]">语义修改器</span>
          <div className="flex items-center gap-1">
            <select
              className="well-control rounded px-1.5 py-0.5 text-[11px]"
              value={newModType}
              onChange={(e) => setNewModType(e.target.value as SmartModifier["type"])}
            >
              <option value="breath">呼吸起伏</option>
              <option value="blink">自动眨眼</option>
              <option value="hair_sway">发丝飘动</option>
              <option value="head_parallax">头部视差</option>
              <option value="lip_sync">口型同步</option>
            </select>
            <button
              type="button"
              className="well-control rounded px-2 py-0.5 text-[11px] text-[#38bdf8] cursor-pointer"
              onClick={() => addModifier(newModType)}
            >
              + 添加
            </button>
          </div>
        </div>

        {project.modifiers.length === 0 ? (
          <div className="text-xs text-[#8f98a8]">
            当前工程暂无语义修改器。可点击右上角「+ 添加」或「智能绑定」一键挂载。
          </div>
        ) : (
          project.modifiers.map((mod) => (
            <div key={mod.id} className="space-y-2 rounded border border-[#2e333d] bg-[#171a1f] p-2.5">
              <div className="flex items-center justify-between gap-1">
                <label className="flex items-center gap-2 text-xs font-medium text-[#eceff4] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mod.enabled}
                    onChange={(e) => updateMod({ ...mod, enabled: e.target.checked })}
                  />
                  <span>{MODIFIER_LABELS[mod.type]}</span>
                </label>
                <div className="flex items-center gap-1">
                  {mode === "advanced" && (
                    <button
                      type="button"
                      disabled={!mod.enabled}
                      className="rounded border border-[#38bdf8]/50 px-1.5 py-0.5 text-[10px] text-[#38bdf8] hover:bg-[#38bdf8]/15 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      onClick={() => bake(mod.id)}
                      title={mod.enabled ? "展开为原生变形器与关键形以便精修" : "请先启用修改器再展开精修"}
                    >
                      展开精修
                    </button>
                  )}
                  <button
                    type="button"
                    title="删除修改器"
                    className="rounded px-1 text-xs text-[#8f98a8] hover:text-rose-400 cursor-pointer"
                    onClick={() => removeModifier(mod.id)}
                  >
                    ×
                  </button>
                </div>
              </div>

              {mod.type === "breath" && (
                <div className="space-y-1.5 text-[11px]">
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>起伏幅度 (px)</span>
                      <span className="tabular-nums">{mod.amplitudeY.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0}
                      max={20}
                      step={0.5}
                      value={mod.amplitudeY}
                      onChange={(e) =>
                        updateMod({ ...mod, amplitudeY: Number(e.target.value) }, `mod_${mod.id}_amp`)
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>呼吸周期 (s)</span>
                      <span className="tabular-nums">{mod.periodSec.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={1.2}
                      max={8}
                      step={0.2}
                      value={mod.periodSec}
                      onChange={(e) =>
                        updateMod({ ...mod, periodSec: Number(e.target.value) }, `mod_${mod.id}_period`)
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <TargetChipSelector
                    label="身体节点"
                    selectedIds={mod.bodyIds}
                    candidates={meshCandidates}
                    onChange={(bodyIds) => updateMod({ ...mod, bodyIds })}
                  />
                  <TargetChipSelector
                    label="头部节点"
                    selectedIds={mod.headIds}
                    candidates={headCandidates}
                    onChange={(headIds) => updateMod({ ...mod, headIds })}
                  />
                </div>
              )}

              {mod.type === "blink" && (
                <div className="space-y-1.5 text-[11px]">
                  <label className="block space-y-0.5">
                    <span className="text-[#8f98a8]">眨眼模式</span>
                    <select
                      className="well-control w-full rounded px-1.5 py-1 text-[11px]"
                      value={mod.mode}
                      onChange={(e) =>
                        updateMod({ ...mod, mode: e.target.value as "squash" | "clip" })
                      }
                    >
                      <option value="squash">压扁闭眼</option>
                      <option value="clip">遮罩闭眼</option>
                    </select>
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>自动眨眼间隔 (s)</span>
                      <span className="tabular-nums">{mod.autoIntervalSec.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={1.5}
                      max={8}
                      step={0.1}
                      value={mod.autoIntervalSec}
                      onChange={(e) =>
                        updateMod(
                          { ...mod, autoIntervalSec: Number(e.target.value) },
                          `mod_${mod.id}_int`,
                        )
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <TargetChipSelector
                    label="左眼/瞳孔"
                    selectedIds={mod.leftEyeIds}
                    candidates={meshCandidates}
                    onChange={(leftEyeIds) => updateMod({ ...mod, leftEyeIds })}
                  />
                  <TargetChipSelector
                    label="右眼/瞳孔"
                    selectedIds={mod.rightEyeIds}
                    candidates={meshCandidates}
                    onChange={(rightEyeIds) => updateMod({ ...mod, rightEyeIds })}
                  />
                  <TargetChipSelector
                    label="左眼睑"
                    selectedIds={mod.leftEyelidIds}
                    candidates={meshCandidates}
                    onChange={(leftEyelidIds) => updateMod({ ...mod, leftEyelidIds })}
                  />
                  <TargetChipSelector
                    label="右眼睑"
                    selectedIds={mod.rightEyelidIds}
                    candidates={meshCandidates}
                    onChange={(rightEyelidIds) => updateMod({ ...mod, rightEyelidIds })}
                  />
                </div>
              )}

              {mod.type === "hair_sway" && (
                <div className="space-y-1.5 text-[11px]">
                  <label className="block space-y-0.5">
                    <span className="text-[#8f98a8]">锚固边缘</span>
                    <select
                      className="well-control w-full rounded px-1.5 py-1 text-[11px]"
                      value={mod.anchorEdge}
                      onChange={(e) =>
                        updateMod({
                          ...mod,
                          anchorEdge: e.target.value as "top" | "bottom" | "left" | "right",
                        })
                      }
                    >
                      <option value="top">顶部固定</option>
                      <option value="bottom">底部固定</option>
                      <option value="left">左侧固定</option>
                      <option value="right">右侧固定</option>
                    </select>
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>摆动幅度 (px)</span>
                      <span className="tabular-nums">{mod.amplitudePx.toFixed(0)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0}
                      max={60}
                      step={1}
                      value={mod.amplitudePx}
                      onChange={(e) =>
                        updateMod({ ...mod, amplitudePx: Number(e.target.value) }, `mod_${mod.id}_amp`)
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>自然微风</span>
                      <span className="tabular-nums">{mod.windStrength.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0}
                      max={1.5}
                      step={0.05}
                      value={mod.windStrength}
                      onChange={(e) =>
                        updateMod({ ...mod, windStrength: Number(e.target.value) }, `mod_${mod.id}_wind`)
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-[#8f98a8]">刚度 ({mod.stiffness})</span>
                      <input
                        type="range"
                        className="w-full"
                        min={5}
                        max={80}
                        step={1}
                        value={mod.stiffness}
                        onChange={(e) =>
                          updateMod({ ...mod, stiffness: Number(e.target.value) }, `mod_${mod.id}_stiff`)
                        }
                        onPointerUp={endTransaction}
                        onBlur={endTransaction}
                      />
                    </label>
                    <label className="block space-y-0.5">
                      <span className="text-[10px] text-[#8f98a8]">阻尼 ({mod.damping})</span>
                      <input
                        type="range"
                        className="w-full"
                        min={0.5}
                        max={12}
                        step={0.2}
                        value={mod.damping}
                        onChange={(e) =>
                          updateMod({ ...mod, damping: Number(e.target.value) }, `mod_${mod.id}_damp`)
                        }
                        onPointerUp={endTransaction}
                        onBlur={endTransaction}
                      />
                    </label>
                  </div>
                  <TargetChipSelector
                    label="目标发丝图层"
                    selectedIds={mod.targetIds}
                    candidates={meshCandidates}
                    onChange={(targetIds) => updateMod({ ...mod, targetIds })}
                  />
                </div>
              )}

              {mod.type === "head_parallax" && (
                <div className="space-y-1.5 text-[11px]">
                  <label className="block space-y-0.5">
                    <span className="text-[#8f98a8]">主控头部节点</span>
                    <select
                      className="well-control w-full rounded px-1.5 py-1 text-[11px]"
                      value={mod.headNodeId}
                      onChange={(e) => updateMod({ ...mod, headNodeId: e.target.value })}
                    >
                      {headCandidates.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>视差强度 X</span>
                      <span className="tabular-nums">{mod.rangeX.toFixed(0)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0}
                      max={40}
                      step={1}
                      value={mod.rangeX}
                      onChange={(e) =>
                        updateMod({ ...mod, rangeX: Number(e.target.value) }, `mod_${mod.id}_rx`)
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>瞳孔追踪范围</span>
                      <span className="tabular-nums">{mod.pupilRangePx.toFixed(0)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0}
                      max={22}
                      step={1}
                      value={mod.pupilRangePx}
                      onChange={(e) =>
                        updateMod(
                          { ...mod, pupilRangePx: Number(e.target.value) },
                          `mod_${mod.id}_pupil`,
                        )
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <TargetChipSelector
                    label="视差随动层"
                    selectedIds={mod.affectedIds}
                    candidates={meshCandidates}
                    onChange={(affectedIds) => updateMod({ ...mod, affectedIds })}
                  />
                  <TargetChipSelector
                    label="瞳孔节点"
                    selectedIds={mod.pupilIds}
                    candidates={meshCandidates}
                    onChange={(pupilIds) => updateMod({ ...mod, pupilIds })}
                  />
                </div>
              )}

              {mod.type === "lip_sync" && (
                <div className="space-y-1.5 text-[11px]">
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>张嘴纵向拉伸</span>
                      <span className="tabular-nums">{mod.openScaleY.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0.5}
                      max={3.5}
                      step={0.05}
                      value={mod.openScaleY}
                      onChange={(e) =>
                        updateMod({ ...mod, openScaleY: Number(e.target.value) }, `mod_${mod.id}_sy`)
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>微笑横向拉伸</span>
                      <span className="tabular-nums">{mod.smileScaleX.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0.8}
                      max={1.6}
                      step={0.02}
                      value={mod.smileScaleX}
                      onChange={(e) =>
                        updateMod({ ...mod, smileScaleX: Number(e.target.value) }, `mod_${mod.id}_sx`)
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>下颌下落 (px)</span>
                      <span className="tabular-nums">{mod.jawDropPx.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0}
                      max={20}
                      step={0.5}
                      value={mod.jawDropPx}
                      onChange={(e) =>
                        updateMod({ ...mod, jawDropPx: Number(e.target.value) }, `mod_${mod.id}_jaw`)
                      }
                      onPointerUp={endTransaction}
                      onBlur={endTransaction}
                    />
                  </label>
                  <TargetChipSelector
                    label="嘴巴节点"
                    selectedIds={mod.mouthIds}
                    candidates={meshCandidates}
                    onChange={(mouthIds) => updateMod({ ...mod, mouthIds })}
                  />
                  <TargetChipSelector
                    label="下巴节点"
                    selectedIds={mod.jawIds}
                    candidates={meshCandidates}
                    onChange={(jawIds) => updateMod({ ...mod, jawIds })}
                  />
                </div>
              )}
            </div>
          ))
        )}
      </section>

      {selected && selected.type === "mesh" && (
        <section className="space-y-2.5 border-b border-[#2e333d] p-3 text-xs">
          <div className="font-medium text-[#eceff4]">当前图层属性 · {selected.name}</div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#8f98a8]">位置 X</span>
              <input
                type="number"
                className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                value={selected.position[0]}
                onChange={(e) =>
                  commitOps([
                    {
                      op: "set_transform",
                      nodeId: selected.id,
                      position: [Number(e.target.value) || 0, selected.position[1]],
                    },
                  ])
                }
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#8f98a8]">位置 Y</span>
              <input
                type="number"
                className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                value={selected.position[1]}
                onChange={(e) =>
                  commitOps([
                    {
                      op: "set_transform",
                      nodeId: selected.id,
                      position: [selected.position[0], Number(e.target.value) || 0],
                    },
                  ])
                }
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#8f98a8]">旋转 (°)</span>
              <input
                type="number"
                step={0.5}
                className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                value={selected.rotation}
                onChange={(e) =>
                  commitOps([
                    {
                      op: "set_transform",
                      nodeId: selected.id,
                      rotation: Number(e.target.value) || 0,
                    },
                  ])
                }
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#8f98a8]">缩放 X / Y</span>
              <div className="flex gap-1">
                <input
                  type="number"
                  step={0.05}
                  className="well-control w-full rounded px-1 py-0.5 tabular-nums"
                  value={selected.scale[0]}
                  onChange={(e) =>
                    commitOps([
                      {
                        op: "set_transform",
                        nodeId: selected.id,
                        scale: [Number(e.target.value) || 1, selected.scale[1]],
                      },
                    ])
                  }
                />
                <input
                  type="number"
                  step={0.05}
                  className="well-control w-full rounded px-1 py-0.5 tabular-nums"
                  value={selected.scale[1]}
                  onChange={(e) =>
                    commitOps([
                      {
                        op: "set_transform",
                        nodeId: selected.id,
                        scale: [selected.scale[0], Number(e.target.value) || 1],
                      },
                    ])
                  }
                />
              </div>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#8f98a8]">锚点 X</span>
              <input
                type="number"
                step={0.02}
                className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                value={selected.pivot[0]}
                onChange={(e) =>
                  commitOps([
                    {
                      op: "set_pivot",
                      nodeId: selected.id,
                      pivot: [Number(e.target.value) || 0, selected.pivot[1]],
                    },
                  ])
                }
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-[#8f98a8]">锚点 Y</span>
              <input
                type="number"
                step={0.02}
                className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                value={selected.pivot[1]}
                onChange={(e) =>
                  commitOps([
                    {
                      op: "set_pivot",
                      nodeId: selected.id,
                      pivot: [selected.pivot[0], Number(e.target.value) || 0],
                    },
                  ])
                }
              />
            </label>
          </div>

          <label className="block space-y-0.5 text-[11px]">
            <div className="flex justify-between text-[#8f98a8]">
              <span>伪 3D 景深</span>
              <span className="tabular-nums">{selected.zDepth.toFixed(2)}</span>
            </div>
            <input
              type="range"
              className="w-full"
              min={-1}
              max={1}
              step={0.05}
              value={selected.zDepth}
              onChange={(e) =>
                commitOps(
                  [{ op: "set_z_depth", nodeId: selected.id, zDepth: Number(e.target.value) }],
                  "已调整景深",
                  `zdepth_${selected.id}`,
                )
              }
              onPointerUp={endTransaction}
              onBlur={endTransaction}
            />
          </label>
          <label className="block space-y-0.5 text-[11px]">
            <div className="flex justify-between text-[#8f98a8]">
              <span>不透明度</span>
              <span className="tabular-nums">{Math.round(selected.opacity * 100)}%</span>
            </div>
            <input
              type="range"
              className="w-full"
              min={0}
              max={1}
              step={0.02}
              value={selected.opacity}
              onChange={(e) =>
                commitOps(
                  [{ op: "set_opacity", nodeId: selected.id, opacity: Number(e.target.value) }],
                  "已调整不透明度",
                  `opacity_${selected.id}`,
                )
              }
              onPointerUp={endTransaction}
              onBlur={endTransaction}
            />
          </label>

          {(() => {
            const mul: Color4 = selected.multiplyColor ?? DEFAULT_MULTIPLY_COLOR;
            const scr: Color4 = selected.screenColor ?? DEFAULT_SCREEN_COLOR;
            const hasMul = isNonDefaultColor(selected.multiplyColor, DEFAULT_MULTIPLY_COLOR);
            const hasScr = isNonDefaultColor(selected.screenColor, DEFAULT_SCREEN_COLOR);
            return (
              <div className="space-y-1.5 rounded border border-[#2e333d] bg-[#171a1f] p-2 text-[11px]">
                <div className="font-medium text-[#c8cfd9]">图层染色</div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-[#8f98a8]">正片叠底染色</span>
                    <button
                      type="button"
                      disabled={!hasMul && !selected.multiplyColor}
                      className="text-[#8f98a8] hover:text-[#38bdf8] cursor-pointer disabled:opacity-40"
                      onClick={() => setNodeTint(selected.id, { multiplyColor: null })}
                    >
                      重置
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      className="h-6 w-8 cursor-pointer rounded border border-[#2e333d] bg-transparent p-0"
                      value={color4ToHex(mul)}
                      onChange={(e) => {
                        const [r, g, b] = hexToRgb01(e.target.value);
                        setNodeTint(
                          selected.id,
                          { multiplyColor: [r, g, b, mul[3]] },
                          `tint_mul_${selected.id}`,
                        );
                      }}
                      onBlur={endTransaction}
                    />
                    <span className="font-mono text-[10px] text-[#c8cfd9]">
                      {color4ToHex(mul)}
                    </span>
                    <label className="ml-auto flex items-center gap-1 text-[10px] text-[#8f98a8]">
                      <span>强度</span>
                      <input
                        type="range"
                        className="w-16"
                        min={0}
                        max={1}
                        step={0.02}
                        value={mul[3]}
                        onChange={(e) =>
                          setNodeTint(
                            selected.id,
                            { multiplyColor: [mul[0], mul[1], mul[2], Number(e.target.value)] },
                            `tint_mul_${selected.id}`,
                          )
                        }
                        onPointerUp={endTransaction}
                        onBlur={endTransaction}
                      />
                      <span className="w-6 text-right tabular-nums">{mul[3].toFixed(2)}</span>
                    </label>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px]">
                    <span className="text-[#8f98a8]">滤色提亮</span>
                    <button
                      type="button"
                      disabled={!hasScr && !selected.screenColor}
                      className="text-[#8f98a8] hover:text-[#38bdf8] cursor-pointer disabled:opacity-40"
                      onClick={() => setNodeTint(selected.id, { screenColor: null })}
                    >
                      重置
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      className="h-6 w-8 cursor-pointer rounded border border-[#2e333d] bg-transparent p-0"
                      value={color4ToHex(scr)}
                      onChange={(e) => {
                        const [r, g, b] = hexToRgb01(e.target.value);
                        setNodeTint(
                          selected.id,
                          { screenColor: [r, g, b, scr[3]] },
                          `tint_scr_${selected.id}`,
                        );
                      }}
                      onBlur={endTransaction}
                    />
                    <span className="font-mono text-[10px] text-[#c8cfd9] tabular-nums">
                      {scr[0].toFixed(2)}, {scr[1].toFixed(2)}, {scr[2].toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}

          <div className="space-y-1.5 rounded border border-[#2e333d] bg-[#171a1f] p-2 text-[11px]">
            <div className="flex items-center justify-between text-[#c8cfd9]">
              <span>网格规格</span>
              <span className="text-[10px] text-[#8f98a8]">
                {selected.meshSpec.kind === "grid"
                  ? `矩形网格 ${selected.meshSpec.cols}×${selected.meshSpec.rows}`
                  : `轮廓优化 (${Math.floor(selected.meshSpec.vertices.length / 2)} 点 / ${Math.floor(selected.meshSpec.triangles.length / 3)} 面)`}
              </span>
            </div>

            {selected.meshSpec.kind === "grid" && (
              <div className="grid grid-cols-2 gap-1.5">
                <label className="space-y-0.5">
                  <span className="text-[10px] text-[#8f98a8]">列数</span>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                    value={selected.meshSpec.cols}
                    onChange={(e) => {
                      const cols = Math.max(1, Math.min(64, Math.round(Number(e.target.value) || 1)));
                      commitOps([
                        {
                          op: "set_mesh_spec",
                          nodeId: selected.id,
                          meshSpec: {
                            kind: "grid",
                            cols,
                            rows: selected.meshSpec.kind === "grid" ? selected.meshSpec.rows : 4,
                          },
                        },
                      ]);
                    }}
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-[#8f98a8]">行数</span>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    className="well-control w-full rounded px-1.5 py-0.5 tabular-nums"
                    value={selected.meshSpec.rows}
                    onChange={(e) => {
                      const rows = Math.max(1, Math.min(64, Math.round(Number(e.target.value) || 1)));
                      commitOps([
                        {
                          op: "set_mesh_spec",
                          nodeId: selected.id,
                          meshSpec: {
                            kind: "grid",
                            cols: selected.meshSpec.kind === "grid" ? selected.meshSpec.cols : 4,
                            rows,
                          },
                        },
                      ]);
                    }}
                  />
                </label>
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <label className="flex items-center gap-1 text-[10px] text-[#8f98a8]">
                <span>密度</span>
                <input
                  type="number"
                  min={2}
                  max={48}
                  value={contourDensity}
                  onChange={(e) =>
                    setContourDensity(Math.max(2, Math.min(48, Math.round(Number(e.target.value) || 8))))
                  }
                  className="well-control w-12 rounded px-1 py-0.5 tabular-nums"
                />
              </label>
              <button
                type="button"
                onClick={() => void regenerateContourMesh(selected.id, contourDensity)}
                className="well-control flex-1 rounded px-2 py-1 text-[11px] text-[#38bdf8] cursor-pointer"
              >
                生成轮廓优化网格
              </button>
            </div>

            {selected.meshSpec.kind === "custom" && (
              <button
                type="button"
                onClick={() =>
                  commitOps([
                    {
                      op: "set_mesh_spec",
                      nodeId: selected.id,
                      meshSpec: { kind: "grid", cols: 4, rows: 4 },
                    },
                  ])
                }
                className="well-control w-full rounded px-2 py-0.5 text-[10px] text-[#8f98a8] cursor-pointer"
              >
                恢复 4×4 规则网格
              </button>
            )}

            {mode === "advanced" && (
              <div className="space-y-1.5 border-t border-[#2e333d] pt-1.5">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-[#c8cfd9]">网格顶点精修</span>
                  <span className="tabular-nums text-[#8f98a8]">
                    已选 {selectedVertexIndices.length} / {getMeshVertexCount(selected.meshSpec)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setVertexEditMode(!vertexEditMode)}
                  className={`w-full rounded border px-2 py-1 text-[11px] cursor-pointer ${
                    vertexEditMode
                      ? "border-[#f59e0b] bg-[#f59e0b]/20 text-[#f59e0b]"
                      : "well-control text-[#38bdf8]"
                  }`}
                >
                  {vertexEditMode ? "退出顶点精修" : "进入顶点精修"}
                </button>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    disabled={selectedVertexIndices.length === 0}
                    onClick={() => resetSelectedVertexDeltas(selected.id, selectedVertexIndices)}
                    className="well-control rounded px-1.5 py-0.5 text-[10px] text-[#c8cfd9] cursor-pointer disabled:opacity-40"
                  >
                    归零选中顶点
                  </button>
                  <button
                    type="button"
                    onClick={() => resetSelectedVertexDeltas(selected.id)}
                    className="well-control rounded px-1.5 py-0.5 text-[10px] text-[#8f98a8] cursor-pointer"
                  >
                    归零全部顶点
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {mode === "advanced" && selected && (
        <section className="space-y-2 border-b border-[#2e333d] p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-[#eceff4]">关键形 ({nodeKeyforms.length})</span>
            <span className="text-[10px] text-[#8f98a8]">{selected.name}</span>
          </div>

          <div className="flex flex-wrap gap-1">
            {selected.type === "warp_deformer" ? (
              <button
                type="button"
                className="well-control rounded px-2 py-1 text-[11px] text-[#38bdf8] cursor-pointer"
                onClick={() => {
                  const coords = getActiveCoords(project, paramOverrides);
                  const deltas: Vec2[] = selected.controlPoints.map((): Vec2 => [0, 0]);
                  recordKeyform(selected.id, "warp_deltas", coords, deltas);
                }}
              >
                记录当前姿态弯曲变形
              </button>
            ) : (
              ([
                "position",
                "rotation",
                "scale",
                ...(selected.type === "mesh"
                  ? ([
                      "opacity",
                      "drawOrder",
                      "vertex_deltas",
                      "multiplyColor",
                      "screenColor",
                    ] as const)
                  : []),
              ] as KeyformProperty[]).map((prop) => (
                <button
                  key={prop}
                  type="button"
                  className="well-control rounded px-1.5 py-0.5 text-[10px] text-[#38bdf8] cursor-pointer"
                  onClick={() => {
                    const coords = getActiveCoords(project, paramOverrides);
                    const defVal: KeyformValue =
                      prop === "position"
                        ? [0, 0]
                        : prop === "scale"
                          ? [1, 1]
                          : prop === "opacity"
                            ? 1
                            : prop === "drawOrder"
                              ? 0
                              : prop === "vertex_deltas" && selected.type === "mesh"
                                ? Array.from(
                                    { length: getMeshVertexCount(selected.meshSpec) },
                                    (): Vec2 => [0, 0],
                                  )
                                : prop === "multiplyColor" && selected.type === "mesh"
                                  ? [...(selected.multiplyColor ?? DEFAULT_MULTIPLY_COLOR)] as Color4
                                  : prop === "screenColor" && selected.type === "mesh"
                                    ? [...(selected.screenColor ?? DEFAULT_SCREEN_COLOR)] as Color4
                                    : 0;
                    recordKeyform(selected.id, prop, coords, defVal);
                  }}
                >
                  + 记录{KEYFORM_PROP_LABELS[prop]}
                </button>
              ))
            )}
          </div>

          {nodeKeyforms.length > 0 && (
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {nodeKeyforms.map((kf) => {
                const badge = curveBadgeLabel(kf.curve);
                const isExpanded = expandedKfId === kf.id;
                return (
                  <div
                    key={kf.id}
                    className="space-y-1.5 rounded border border-[#2e333d] bg-[#171a1f] px-2 py-1 text-[10px]"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => jumpToKeyform(kf)}
                        className="min-w-0 flex-1 text-left hover:text-[#38bdf8] cursor-pointer"
                        title="点击跳转到该关键形姿态坐标"
                      >
                        <div className="flex items-center gap-1 truncate font-medium text-[#eceff4]">
                          <span className="truncate">
                            {KEYFORM_PROP_LABELS[kf.property]} ·{" "}
                            {Object.entries(kf.coords)
                              .map(([k, v]) => `${paramNameMap.get(k) ?? k}=${v}`)
                              .join(", ")}
                          </span>
                          {badge && (
                            <span className="shrink-0 rounded bg-[#38bdf8]/20 px-1 text-[9px] text-[#38bdf8]">
                              {badge}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[#8f98a8]">{formatKeyformValue(kf.value)}</div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpandedKfId(isExpanded ? null : kf.id)}
                        className="shrink-0 rounded border border-[#2e333d] px-1 py-0.5 text-[9px] text-[#c8cfd9] hover:border-[#38bdf8] cursor-pointer"
                        title="展开曲线与数值编辑"
                      >
                        {isExpanded ? "收起" : "曲线/编辑"}
                      </button>
                      <button
                        type="button"
                        className="shrink-0 text-[#8f98a8] hover:text-rose-400 cursor-pointer"
                        onClick={() => deleteKeyform(kf.id)}
                      >
                        ×
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="space-y-1.5 border-t border-[#2e333d] pt-1.5">
                        {(kf.property === "multiplyColor" || kf.property === "screenColor") &&
                          Array.isArray(kf.value) &&
                          kf.value.length === 4 &&
                          typeof kf.value[0] === "number" && (() => {
                            const c = kf.value as Color4;
                            return (
                              <div className="flex items-center gap-1.5">
                                <input
                                  type="color"
                                  className="h-5 w-7 cursor-pointer rounded border border-[#2e333d] bg-transparent p-0"
                                  value={color4ToHex(c)}
                                  onChange={(e) => {
                                    const [r, g, b] = hexToRgb01(e.target.value);
                                    updateKeyformValue(
                                      kf.id,
                                      [r, g, b, c[3]],
                                      `kf_val_${kf.id}`,
                                    );
                                  }}
                                  onBlur={endTransaction}
                                />
                                {kf.property === "multiplyColor" && (
                                  <label className="flex flex-1 items-center gap-1 text-[10px] text-[#8f98a8]">
                                    <span>强度</span>
                                    <input
                                      type="range"
                                      className="flex-1"
                                      min={0}
                                      max={1}
                                      step={0.02}
                                      value={c[3]}
                                      onChange={(e) =>
                                        updateKeyformValue(
                                          kf.id,
                                          [c[0], c[1], c[2], Number(e.target.value)],
                                          `kf_val_${kf.id}`,
                                        )
                                      }
                                      onPointerUp={endTransaction}
                                      onBlur={endTransaction}
                                    />
                                    <span className="tabular-nums">{c[3].toFixed(2)}</span>
                                  </label>
                                )}
                              </div>
                            );
                          })()}

                        {(kf.property === "drawOrder" ||
                          kf.property === "rotation" ||
                          kf.property === "opacity") &&
                          typeof kf.value === "number" && (
                            <label className="flex items-center justify-between gap-2 text-[10px]">
                              <span className="text-[#8f98a8]">{KEYFORM_PROP_LABELS[kf.property]}</span>
                              {kf.property === "opacity" ? (
                                <input
                                  type="range"
                                  className="w-28"
                                  min={0}
                                  max={1}
                                  step={0.02}
                                  value={kf.value}
                                  onChange={(e) =>
                                    updateKeyformValue(
                                      kf.id,
                                      Number(e.target.value),
                                      `kf_val_${kf.id}`,
                                    )
                                  }
                                  onPointerUp={endTransaction}
                                  onBlur={endTransaction}
                                />
                              ) : (
                                <input
                                  type="number"
                                  step={kf.property === "drawOrder" ? 1 : 0.5}
                                  className="well-control w-20 rounded px-1 py-0.5 tabular-nums"
                                  value={kf.value}
                                  onChange={(e) =>
                                    updateKeyformValue(
                                      kf.id,
                                      Number(e.target.value) || 0,
                                      `kf_val_${kf.id}`,
                                    )
                                  }
                                  onBlur={endTransaction}
                                />
                              )}
                            </label>
                          )}

                        <KeyformCurveEditor
                          curve={kf.curve}
                          txKey={`curve_${kf.id}`}
                          onChange={(nextCurve, tx) => updateKeyformCurve(kf.id, nextCurve, tx)}
                          onCommitEnd={endTransaction}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {project.parameters.length >= 2 && (
            <div className="space-y-1.5 rounded border border-[#2e333d] bg-[#171a1f] p-2 text-[10px]">
              <div className="text-[#8f98a8]">2D / 3D+ 角点自动合成</div>
              <div className="grid grid-cols-3 gap-1">
                <select
                  className="well-control rounded px-1 py-0.5"
                  value={synthProp}
                  onChange={(e) => setSynthProp(e.target.value as KeyformProperty)}
                >
                  {(Object.keys(KEYFORM_PROP_LABELS) as KeyformProperty[]).map((prop) => (
                    <option key={prop} value={prop}>
                      {KEYFORM_PROP_LABELS[prop]}
                    </option>
                  ))}
                </select>
                <select
                  className="well-control rounded px-1 py-0.5"
                  value={synthParamX}
                  onChange={(e) => setSynthParamX(e.target.value)}
                >
                  {project.parameters.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select
                  className="well-control rounded px-1 py-0.5"
                  value={synthParamY}
                  onChange={(e) => setSynthParamY(e.target.value)}
                >
                  {project.parameters.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              {project.parameters.length >= 3 && (
                <select
                  className="well-control w-full rounded px-1 py-0.5"
                  value={synthParamZ}
                  onChange={(e) => setSynthParamZ(e.target.value)}
                >
                  <option value="">可选第 3 轴（留空仅做 2D 合成）</option>
                  {project.parameters
                    .filter((p) => p.id !== synthParamX && p.id !== synthParamY)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              )}
              <button
                type="button"
                className="well-control w-full rounded px-2 py-1 text-[11px] text-[#38bdf8] cursor-pointer"
                onClick={() => {
                  if (synthParamZ) {
                    synthesizeMultiAxisCorners(selected.id, synthProp, [
                      synthParamX,
                      synthParamY,
                      synthParamZ,
                    ]);
                  } else {
                    synthesizeCorners(selected.id, synthProp, synthParamX, synthParamY);
                  }
                }}
              >
                {synthParamZ
                  ? `3D 合成角点 (${paramNameMap.get(synthParamX) ?? synthParamX}×${paramNameMap.get(synthParamY) ?? synthParamY}×${paramNameMap.get(synthParamZ) ?? synthParamZ})`
                  : `2D 合成四角 (${paramNameMap.get(synthParamX) ?? synthParamX}×${paramNameMap.get(synthParamY) ?? synthParamY})`}
              </button>
            </div>
          )}
        </section>
      )}

      {mode === "advanced" && (
        <section className="space-y-2 p-3 text-xs">
          <div className="font-medium text-[#eceff4]">
            接缝自动缝合 ({(project.glue ?? []).length})
          </div>
          {meshes.length >= 2 && (
            <div className="space-y-1.5 rounded border border-[#2e333d] bg-[#171a1f] p-2 text-[11px]">
              <div className="grid grid-cols-2 gap-1">
                <select
                  className="well-control rounded px-1 py-0.5 text-[10px]"
                  value={effGlueA}
                  onChange={(e) => setGlueMeshA(e.target.value)}
                >
                  {meshes.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
                <select
                  className="well-control rounded px-1 py-0.5 text-[10px]"
                  value={effGlueB}
                  onChange={(e) => setGlueMeshB(e.target.value)}
                >
                  {meshes.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-1 text-[10px] text-[#8f98a8]">
                  <span>阈值(px)</span>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    value={glueDist}
                    onChange={(e) => setGlueDist(Math.max(1, Number(e.target.value) || 8))}
                    className="well-control w-12 rounded px-1 py-0.5 tabular-nums"
                  />
                </label>
                <button
                  type="button"
                  disabled={!effGlueA || !effGlueB || effGlueA === effGlueB}
                  onClick={() => createAutoGlue(effGlueA, effGlueB, glueDist)}
                  className="well-control flex-1 rounded px-2 py-1 text-[11px] text-[#38bdf8] cursor-pointer disabled:opacity-40"
                >
                  + 缝合相邻图层
                </button>
              </div>
            </div>
          )}

          {(project.glue ?? []).map((g) => (
            <div
              key={g.id}
              className="flex items-center justify-between gap-1 rounded border border-[#2e333d] bg-[#171a1f] px-2 py-1 text-[11px]"
            >
              <label className="flex min-w-0 items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={g.enabled}
                  onChange={(e) =>
                    commitOps([{ op: "upsert_glue", glue: { ...g, enabled: e.target.checked } }])
                  }
                />
                <span className="truncate text-[#c8cfd9]">
                  {g.name} ({g.pairs.length} 对)
                </span>
              </label>
              <button
                type="button"
                className="text-[#8f98a8] hover:text-rose-400 cursor-pointer"
                onClick={() => removeGlue(g.id)}
              >
                ×
              </button>
            </div>
          ))}
        </section>
      )}
    </aside>
  );
}
