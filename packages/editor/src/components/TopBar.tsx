import { useRef } from "react";
import { importPsdInBrowser } from "../psdBrowser.js";
import { useEditorStore } from "../store/editorStore.js";

export function TopBar() {
  const fileRef = useRef<HTMLInputElement>(null);
  const project = useEditorStore((s) => s.project);
  const mode = useEditorStore((s) => s.mode);
  const liveSync = useEditorStore((s) => s.liveSyncConnected);
  const undoLen = useEditorStore((s) => s.undoStack.length);
  const redoLen = useEditorStore((s) => s.redoStack.length);
  const setMode = useEditorStore((s) => s.setMode);
  const setProject = useEditorStore((s) => s.setProject);
  const setStatus = useEditorStore((s) => s.setStatusMessage);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  const handleImportPsd = async (file: File) => {
    try {
      const bundle = await importPsdInBrowser(file);
      setProject(bundle.project, bundle.assetUrls, `已导入 PSD：${file.name}`);
    } catch (err) {
      setStatus(`PSD 导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleExport = async () => {
    if (!project) return;
    if (liveSync) {
      const resp = await fetch("/api/export", { method: "POST" });
      if (resp.ok) {
        const data = await resp.json();
        setStatus(`已导出独立播放器 -> ${data.outputDir}`);
        return;
      }
    }
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "rig.json";
    a.click();
    URL.revokeObjectURL(url);
    setStatus("已下载 rig.json（在 openrig studio 模式下可一键导出完整网页播放器）");
  };

  return (
    <header className="panel-surface flex h-11 shrink-0 items-center justify-between border-b px-3">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-2">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#38bdf8]" aria-hidden="true" />
          <span className="text-sm font-semibold tracking-tight text-[#eceff4]">OpenRig</span>
        </div>
        <span className="h-4 w-px bg-[#2e333d]" aria-hidden="true" />
        <input
          ref={fileRef}
          type="file"
          accept=".psd"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportPsd(f);
            e.target.value = "";
          }}
        />
        <button
          type="button"
          className="well-control rounded px-2.5 py-1 text-xs cursor-pointer"
          onClick={() => fileRef.current?.click()}
        >
          导入 PSD
        </button>
        <div className="flex items-center rounded border border-[#2e333d] bg-[#16191d] p-0.5">
          <button
            type="button"
            className={`rounded px-2.5 py-0.5 text-xs cursor-pointer ${
              mode === "beginner" ? "bg-[#38bdf8] text-[#0c1117] font-semibold" : "text-[#8f98a8]"
            }`}
            onClick={() => setMode("beginner")}
          >
            新手积木
          </button>
          <button
            type="button"
            className={`rounded px-2.5 py-0.5 text-xs cursor-pointer ${
              mode === "advanced" ? "bg-[#38bdf8] text-[#0c1117] font-semibold" : "text-[#8f98a8]"
            }`}
            onClick={() => setMode("advanced")}
          >
            高级网格
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={undoLen === 0}
          className="well-control rounded px-2 py-1 text-xs cursor-pointer disabled:opacity-40"
          onClick={undo}
          title="撤销 (Ctrl+Z)"
        >
          撤销
        </button>
        <button
          type="button"
          disabled={redoLen === 0}
          className="well-control rounded px-2 py-1 text-xs cursor-pointer disabled:opacity-40"
          onClick={redo}
          title="重做 (Ctrl+Y)"
        >
          重做
        </button>
        <span className="h-4 w-px bg-[#2e333d]" aria-hidden="true" />
        <div className="flex items-center gap-1.5 rounded border border-[#2e333d] bg-[#16191d] px-2 py-1 text-[11px] text-[#8f98a8]">
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ background: liveSync ? "#34d399" : "#565f70" }}
            aria-hidden="true"
          />
          <span>{liveSync ? "Agent 实时同步" : "本地预览"}</span>
        </div>
        <button
          type="button"
          className="rounded bg-[#38bdf8] px-3 py-1 text-xs font-semibold text-[#0c1117] hover:bg-[#5ccbfa] cursor-pointer"
          onClick={() => void handleExport()}
        >
          {liveSync ? "导出播放器" : "导出 rig.json"}
        </button>
      </div>
    </header>
  );
}
