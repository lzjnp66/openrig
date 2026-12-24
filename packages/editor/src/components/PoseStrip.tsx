import { useState } from "react";
import { useEditorStore } from "../store/editorStore.js";

const PRESET_LABELS: Record<string, string> = {
  default: "默认",
  blink: "闭眼",
  look_left: "左看",
  look_right: "右看",
  look_up: "上看",
  look_down: "下看",
  breath_peak: "呼吸峰值",
  wind_sway: "微风吹拂",
  smile: "微笑",
  happy: "开心",
  talk: "张嘴说话",
  wave: "挥手",
  shy: "害羞脸红",
  blush: "脸红",
};

export function PoseStrip() {
  const [adding, setAdding] = useState(false);
  const [presetName, setPresetName] = useState("");

  const project = useEditorStore((s) => s.project);
  const activePose = useEditorStore((s) => s.activePose);
  const mouseTracking = useEditorStore((s) => s.mouseTracking);
  const webcamTracking = useEditorStore((s) => s.webcamTracking);
  const micLipSync = useEditorStore((s) => s.micLipSync);
  const statusMessage = useEditorStore((s) => s.statusMessage);
  const setPose = useEditorStore((s) => s.setPose);
  const setMouseTracking = useEditorStore((s) => s.setMouseTracking);
  const setWebcamTracking = useEditorStore((s) => s.setWebcamTracking);
  const setMicLipSync = useEditorStore((s) => s.setMicLipSync);
  const savePreset = useEditorStore((s) => s.savePreset);
  const removePreset = useEditorStore((s) => s.removePreset);

  const presetNames = Object.keys(project?.presets ?? {});

  const handleSave = () => {
    const trimmed = presetName.trim();
    if (!trimmed) return;
    savePreset(trimmed);
    setPresetName("");
    setAdding(false);
  };

  return (
    <footer className="panel-surface flex h-12 shrink-0 items-center justify-between gap-3 border-t px-3 text-xs">
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
        <button
          type="button"
          className={`shrink-0 rounded px-2.5 py-1 text-xs cursor-pointer ${
            activePose === "idle"
              ? "bg-[#38bdf8] text-[#0c1117] font-semibold"
              : "well-control text-[#c8cfd9]"
          }`}
          onClick={() => setPose("idle")}
        >
          自动待机
        </button>

        {presetNames.map((id) => (
          <div key={id} className="group flex shrink-0 items-center">
            <button
              type="button"
              className={`rounded px-2.5 py-1 text-xs cursor-pointer ${
                activePose === id
                  ? "bg-[#38bdf8] text-[#0c1117] font-semibold"
                  : "well-control text-[#c8cfd9]"
              } ${id !== "default" ? "rounded-r-none border-r-0" : ""}`}
              onClick={() => setPose(id)}
            >
              {PRESET_LABELS[id] ?? id}
            </button>
            {id !== "default" && (
              <button
                type="button"
                title={`删除预设 ${PRESET_LABELS[id] ?? id}`}
                onClick={() => removePreset(id)}
                className={`rounded-r border px-1.5 py-1 text-[11px] cursor-pointer ${
                  activePose === id
                    ? "border-[#38bdf8] bg-[#38bdf8]/85 text-[#0c1117] hover:bg-rose-400"
                    : "well-control text-[#8f98a8] hover:text-rose-400"
                }`}
              >
                ×
              </button>
            )}
          </div>
        ))}

        {project && (
          adding ? (
            <div className="flex shrink-0 items-center gap-1">
              <input
                type="text"
                placeholder="预设名称"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") handleSave();
                  if (e.key === "Escape") setAdding(false);
                }}
                className="well-control w-24 rounded px-2 py-0.5 text-xs"
                autoFocus
              />
              <button
                type="button"
                onClick={handleSave}
                className="rounded bg-[#38bdf8] px-2 py-1 text-xs font-semibold text-[#0c1117] cursor-pointer"
              >
                保存
              </button>
              <button
                type="button"
                onClick={() => setAdding(false)}
                className="well-control rounded px-1.5 py-1 text-xs text-[#8f98a8] cursor-pointer"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="well-control shrink-0 rounded px-2 py-1 text-xs text-[#38bdf8] cursor-pointer"
              onClick={() => setAdding(true)}
              title="将当前参数姿态保存为预设"
            >
              + 保存预设
            </button>
          )
        )}

        <span className="mx-1 h-4 w-px shrink-0 bg-[#2e333d]" aria-hidden="true" />
        <label className="flex shrink-0 items-center gap-1.5 text-[11px] text-[#c8cfd9] cursor-pointer">
          <input
            type="checkbox"
            checked={mouseTracking}
            onChange={(e) => setMouseTracking(e.target.checked)}
          />
          <span>视线跟随</span>
        </label>
        <label className="flex shrink-0 items-center gap-1.5 text-[11px] text-[#c8cfd9] cursor-pointer">
          <input
            type="checkbox"
            checked={webcamTracking}
            onChange={(e) => setWebcamTracking(e.target.checked)}
          />
          <span>摄像头面捕</span>
        </label>
        <label className="flex shrink-0 items-center gap-1.5 text-[11px] text-[#c8cfd9] cursor-pointer">
          <input
            type="checkbox"
            checked={micLipSync}
            onChange={(e) => setMicLipSync(e.target.checked)}
          />
          <span>麦克风口型</span>
        </label>
      </div>

      <div className="max-w-[320px] shrink-0 truncate text-[11px] text-[#8f98a8]" title={statusMessage}>
        {statusMessage}
      </div>
    </footer>
  );
}
