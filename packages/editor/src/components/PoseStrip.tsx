import { useEditorStore } from "../store/editorStore.js";

const POSES = [
  { id: "idle", label: "自动待机" },
  { id: "default", label: "默认" },
  { id: "blink", label: "闭眼" },
  { id: "look_left", label: "左看" },
  { id: "look_right", label: "右看" },
  { id: "breath_peak", label: "呼吸峰值" },
  { id: "wind_sway", label: "微风吹拂" },
];

export function PoseStrip() {
  const activePose = useEditorStore((s) => s.activePose);
  const mouseTracking = useEditorStore((s) => s.mouseTracking);
  const statusMessage = useEditorStore((s) => s.statusMessage);
  const setPose = useEditorStore((s) => s.setPose);
  const setMouseTracking = useEditorStore((s) => s.setMouseTracking);

  return (
    <footer className="panel-surface flex h-12 shrink-0 items-center justify-between border-t px-3 text-xs">
      <div className="flex items-center gap-1.5">
        {POSES.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`rounded px-2.5 py-1 text-xs cursor-pointer ${
              activePose === p.id
                ? "bg-[#38bdf8] text-[#0c1117] font-semibold"
                : "well-control text-[#c8cfd9]"
            }`}
            onClick={() => setPose(p.id)}
          >
            {p.label}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-[#2e333d]" aria-hidden="true" />
        <label className="flex items-center gap-1.5 text-[11px] text-[#c8cfd9] cursor-pointer">
          <input
            type="checkbox"
            checked={mouseTracking}
            onChange={(e) => setMouseTracking(e.target.checked)}
          />
          <span>视线跟随</span>
        </label>
      </div>

      <div className="truncate text-[11px] text-[#8f98a8]">{statusMessage}</div>
    </footer>
  );
}
