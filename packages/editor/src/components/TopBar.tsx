import { useRef, useState } from "react";
import { Diagnostic } from "@openrig/spec";
import { useEditorStore } from "../store/editorStore.js";

export function TopBar() {
  const psdRef = useRef<HTMLInputElement>(null);
  const pngRef = useRef<HTMLInputElement>(null);
  const jsonRef = useRef<HTMLInputElement>(null);
  const [diagOpen, setDiagOpen] = useState(false);

  const project = useEditorStore((s) => s.project);
  const validation = useEditorStore((s) => s.validation);
  const mode = useEditorStore((s) => s.mode);
  const liveSync = useEditorStore((s) => s.liveSyncConnected);
  const undoLen = useEditorStore((s) => s.undoStack.length);
  const redoLen = useEditorStore((s) => s.redoStack.length);
  const setMode = useEditorStore((s) => s.setMode);
  const setStatus = useEditorStore((s) => s.setStatusMessage);
  const setSelectedNode = useEditorStore((s) => s.setSelectedNode);
  const loadDemoProject = useEditorStore((s) => s.loadDemoProject);
  const importPsdFile = useEditorStore((s) => s.importPsdFile);
  const importPngFiles = useEditorStore((s) => s.importPngFiles);
  const importProjectJsonFile = useEditorStore((s) => s.importProjectJsonFile);
  const runAutoRig = useEditorStore((s) => s.runAutoRig);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  const handleLoadDemo = async () => {
    try {
      await loadDemoProject();
    } catch (err) {
      setStatus(`示例立绘加载失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportPsd = async (file: File) => {
    try {
      await importPsdFile(file);
    } catch (err) {
      setStatus(`PSD 导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportPngs = async (files: FileList) => {
    try {
      await importPngFiles(Array.from(files));
    } catch (err) {
      setStatus(`PNG 导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleImportJson = async (file: File) => {
    try {
      await importProjectJsonFile(file);
    } catch (err) {
      setStatus(`工程文件打开失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleExport = async (singleFile = false) => {
    if (!project) return;
    if (liveSync) {
      const resp = await fetch(singleFile ? "/api/export?singleFile=1" : "/api/export", {
        method: "POST",
      });
      if (resp.ok) {
        const data = await resp.json();
        setStatus(
          singleFile
            ? `已导出单文件播放器 -> ${data.htmlPath ?? data.outputDir}`
            : `已导出独立播放器 -> ${data.outputDir}`,
        );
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
    setStatus("已下载工程文件（在桌面端或本地实时同步模式下可一键导出独立网页播放器）");
  };

  const handleSelectDiagnostic = (diag: Diagnostic) => {
    if (!project || !diag.targetId) {
      setDiagOpen(false);
      return;
    }
    const directNode = project.nodes.find((n) => n.id === diag.targetId);
    if (directNode) {
      setSelectedNode(directNode.id);
      setStatus(`已定位节点：${directNode.name}`);
      setDiagOpen(false);
      return;
    }
    const kf = project.keyforms.find((k) => k.id === diag.targetId);
    if (kf && project.nodes.some((n) => n.id === kf.targetId)) {
      setSelectedNode(kf.targetId);
      setMode("advanced");
      setStatus(`已定位关键形所属节点：${kf.targetId}`);
      setDiagOpen(false);
      return;
    }
    const glue = (project.glue ?? []).find((g) => g.id === diag.targetId);
    if (glue && project.nodes.some((n) => n.id === glue.meshAId)) {
      setSelectedNode(glue.meshAId);
      setMode("advanced");
      setStatus(`已定位缝合约束：${glue.name}`);
      setDiagOpen(false);
      return;
    }
    setStatus(`${diag.code}: ${diag.message}`);
    setDiagOpen(false);
  };

  const errCount = validation.errors.length;
  const warnCount = validation.warnings.length;
  const allDiagnostics: Diagnostic[] = [...validation.errors, ...validation.warnings];

  return (
    <header className="panel-surface relative z-30 flex h-11 shrink-0 items-center justify-between border-b px-3">
      <div className="flex items-center gap-2 overflow-x-auto">
        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#38bdf8]" aria-hidden="true" />
          <span className="text-sm font-semibold tracking-tight text-[#eceff4]">OpenRig 动绘工坊</span>
        </div>
        <span className="h-4 w-px shrink-0 bg-[#2e333d]" aria-hidden="true" />

        <input
          ref={psdRef}
          type="file"
          accept=".psd"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportPsd(f);
            e.target.value = "";
          }}
        />
        <input
          ref={pngRef}
          type="file"
          accept=".png,image/png"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleImportPngs(e.target.files);
            }
            e.target.value = "";
          }}
        />
        <input
          ref={jsonRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleImportJson(f);
            e.target.value = "";
          }}
        />

        <button
          type="button"
          className="well-control shrink-0 rounded px-2 py-1 text-xs cursor-pointer"
          onClick={() => void handleLoadDemo()}
          title="载入内置 13 图层晴音示例立绘"
        >
          示例立绘
        </button>
        <button
          type="button"
          className="well-control shrink-0 rounded px-2 py-1 text-xs cursor-pointer"
          onClick={() => psdRef.current?.click()}
        >
          导入 PSD
        </button>
        <button
          type="button"
          className="well-control shrink-0 rounded px-2 py-1 text-xs cursor-pointer"
          onClick={() => pngRef.current?.click()}
        >
          导入 PNG
        </button>
        <button
          type="button"
          className="well-control shrink-0 rounded px-2 py-1 text-xs cursor-pointer"
          onClick={() => jsonRef.current?.click()}
          title="打开本地 rig.json 工程文件"
        >
          打开工程文件
        </button>
        <button
          type="button"
          disabled={!project}
          className="well-control shrink-0 rounded px-2 py-1 text-xs text-[#38bdf8] cursor-pointer disabled:opacity-40"
          onClick={runAutoRig}
          title="根据图层名称自动识别五官并生成层级、裁剪与语义修改器"
        >
          智能绑定
        </button>

        <span className="h-4 w-px shrink-0 bg-[#2e333d]" aria-hidden="true" />

        <div className="flex shrink-0 items-center rounded border border-[#2e333d] bg-[#16191d] p-0.5">
          <button
            type="button"
            className={`rounded px-2 py-0.5 text-xs cursor-pointer ${
              mode === "beginner" ? "bg-[#38bdf8] text-[#0c1117] font-semibold" : "text-[#8f98a8]"
            }`}
            onClick={() => setMode("beginner")}
          >
            新手积木
          </button>
          <button
            type="button"
            className={`rounded px-2 py-0.5 text-xs cursor-pointer ${
              mode === "advanced" ? "bg-[#38bdf8] text-[#0c1117] font-semibold" : "text-[#8f98a8]"
            }`}
            onClick={() => setMode("advanced")}
          >
            高级网格
          </button>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        {project && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setDiagOpen((o) => !o)}
              className={`flex items-center gap-1.5 rounded border px-2 py-1 text-[11px] tabular-nums cursor-pointer ${
                errCount > 0
                  ? "border-rose-500/50 bg-rose-950/50 text-rose-300"
                  : warnCount > 0
                    ? "border-amber-500/50 bg-amber-950/40 text-amber-300"
                    : "border-emerald-500/40 bg-emerald-950/30 text-emerald-300"
              }`}
              title="查看工程校验诊断"
            >
              <span
                className="inline-block h-1.5 w-1.5 rounded-full"
                style={{
                  background: errCount > 0 ? "#fb7185" : warnCount > 0 ? "#fbbf24" : "#34d399",
                }}
              />
              <span>
                {errCount === 0 && warnCount === 0
                  ? "0 错误"
                  : `${errCount} 错误 · ${warnCount} 警告`}
              </span>
            </button>

            {diagOpen && (
              <div className="panel-surface studio-scroll absolute right-0 top-9 z-50 max-h-72 w-80 overflow-y-auto rounded border p-2 shadow-xl">
                <div className="mb-1.5 flex items-center justify-between border-b border-[#2e333d] pb-1 text-xs font-semibold text-[#eceff4]">
                  <span>工程校验结果</span>
                  <button
                    type="button"
                    className="text-[#8f98a8] hover:text-[#eceff4] cursor-pointer"
                    onClick={() => setDiagOpen(false)}
                  >
                    ×
                  </button>
                </div>
                {allDiagnostics.length === 0 ? (
                  <div className="py-2 text-xs text-emerald-300">全部检查通过，无错误或警告。</div>
                ) : (
                  <div className="space-y-1">
                    {allDiagnostics.map((d, i) => (
                      <button
                        key={`${d.code}-${d.targetId ?? i}`}
                        type="button"
                        onClick={() => handleSelectDiagnostic(d)}
                        className="block w-full rounded border border-[#2e333d] bg-[#16191d] p-1.5 text-left text-[11px] hover:border-[#38bdf8] cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={
                              d.severity === "error" ? "font-semibold text-rose-300" : "font-semibold text-amber-300"
                            }
                          >
                            {d.code}
                          </span>
                          {d.targetId && (
                            <span className="truncate text-[10px] text-[#38bdf8]">{d.targetId}</span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[#c8cfd9]">{d.message}</div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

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
          <span>{liveSync ? "本地实时同步" : "本地预览"}</span>
        </div>
        {liveSync && (
          <button
            type="button"
            disabled={!project}
            className="well-control shrink-0 rounded px-2 py-1 text-xs text-[#38bdf8] cursor-pointer disabled:opacity-40"
            onClick={() => void handleExport(true)}
            title="将资源内联导出为单个离线 HTML 文件"
          >
            单文件导出
          </button>
        )}
        <button
          type="button"
          disabled={!project}
          className="rounded bg-[#38bdf8] px-3 py-1 text-xs font-semibold text-[#0c1117] hover:bg-[#5ccbfa] cursor-pointer disabled:opacity-40"
          onClick={() => void handleExport(false)}
        >
          {liveSync ? "导出播放器" : "导出工程文件"}
        </button>
      </div>
    </header>
  );
}
