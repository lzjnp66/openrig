import { SmartModifier } from "@openrig/spec";
import { useEditorStore } from "../store/editorStore.js";

const MODIFIER_LABELS: Record<SmartModifier["type"], string> = {
  breath: "呼吸起伏",
  blink: "自动眨眼",
  hair_sway: "发丝柔体飘动",
  head_parallax: "伪 2.5D 视线视差",
};

export function InspectorPanel() {
  const project = useEditorStore((s) => s.project);
  const selectedId = useEditorStore((s) => s.selectedNodeId);
  const mode = useEditorStore((s) => s.mode);
  const showWireframe = useEditorStore((s) => s.showWireframe);
  const paramOverrides = useEditorStore((s) => s.paramOverrides);
  const commitOps = useEditorStore((s) => s.commitOps);
  const bake = useEditorStore((s) => s.bake);
  const setShowWireframe = useEditorStore((s) => s.setShowWireframe);
  const setParamOverride = useEditorStore((s) => s.setParamOverride);

  if (!project) {
    return (
      <aside className="panel-surface w-[300px] shrink-0 border-l p-3 text-xs text-[#8f98a8]">
        加载工程后可在此调整语义积木与参数。
      </aside>
    );
  }

  const selected = project.nodes.find((n) => n.id === selectedId);
  const updateMod = (mod: SmartModifier) => {
    commitOps([{ op: "upsert_modifier", modifier: mod }], `已调整 ${MODIFIER_LABELS[mod.type]}`);
  };

  return (
    <aside className="panel-surface studio-scroll flex w-[300px] shrink-0 flex-col overflow-y-auto border-l">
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
          <div className="space-y-2 pt-1">
            {project.parameters.map((p) => {
              const val = paramOverrides[p.id] ?? p.default;
              return (
                <label key={p.id} className="block space-y-0.5">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[#c8cfd9]">{p.name}</span>
                    <span className="tabular-nums text-[#8f98a8]">{val.toFixed(2)}</span>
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
                </label>
              );
            })}
          </div>
        </section>
      )}

      <section className="space-y-3 border-b border-[#2e333d] p-3">
        {project.modifiers.length === 0 ? (
          <div className="text-xs text-[#8f98a8]">
            当前工程暂无语义修改器。可由 Agent 通过 MCP/CLI 挂载，或在「高级网格」中编辑关键形。
          </div>
        ) : (
          project.modifiers.map((mod) => (
            <div key={mod.id} className="space-y-2 rounded border border-[#2e333d] bg-[#171a1f] p-2.5">
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs font-medium text-[#eceff4] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mod.enabled}
                    onChange={(e) => updateMod({ ...mod, enabled: e.target.checked })}
                  />
                  <span>{MODIFIER_LABELS[mod.type]}</span>
                </label>
                {mode === "advanced" && (
                  <button
                    type="button"
                    className="rounded border border-[#38bdf8]/50 px-1.5 py-0.5 text-[10px] text-[#38bdf8] hover:bg-[#38bdf8]/15 cursor-pointer"
                    onClick={() => bake(mod.id)}
                    title="展开为原生 WarpDeformer / Keyform 以便逐点精修"
                  >
                    展开精修
                  </button>
                )}
              </div>

              {mod.type === "breath" && (
                <label className="block space-y-0.5 text-[11px]">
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
                    onChange={(e) => updateMod({ ...mod, amplitudeY: Number(e.target.value) })}
                  />
                </label>
              )}

              {mod.type === "hair_sway" && (
                <div className="space-y-1.5 text-[11px]">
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
                      onChange={(e) => updateMod({ ...mod, amplitudePx: Number(e.target.value) })}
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
                      onChange={(e) => updateMod({ ...mod, windStrength: Number(e.target.value) })}
                    />
                  </label>
                </div>
              )}

              {mod.type === "head_parallax" && (
                <div className="space-y-1.5 text-[11px]">
                  <label className="block space-y-0.5">
                    <div className="flex justify-between text-[#8f98a8]">
                      <span>视差强度</span>
                      <span className="tabular-nums">{mod.rangeX.toFixed(0)}</span>
                    </div>
                    <input
                      type="range"
                      className="w-full"
                      min={0}
                      max={40}
                      step={1}
                      value={mod.rangeX}
                      onChange={(e) => updateMod({ ...mod, rangeX: Number(e.target.value) })}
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
                      onChange={(e) => updateMod({ ...mod, pupilRangePx: Number(e.target.value) })}
                    />
                  </label>
                </div>
              )}
            </div>
          ))
        )}
      </section>

      {selected && selected.type === "mesh" && (
        <section className="space-y-2 p-3 text-xs">
          <div className="font-medium text-[#eceff4]">当前图层属性</div>
          <label className="block space-y-0.5 text-[11px]">
            <div className="flex justify-between text-[#8f98a8]">
              <span>伪 3D 景深 zDepth</span>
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
                commitOps([{ op: "set_z_depth", nodeId: selected.id, zDepth: Number(e.target.value) }])
              }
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
                commitOps([{ op: "set_opacity", nodeId: selected.id, opacity: Number(e.target.value) }])
              }
            />
          </label>
        </section>
      )}
    </aside>
  );
}
