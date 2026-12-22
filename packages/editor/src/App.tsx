import { useEffect } from "react";
import { migrateProject, OpenRigProject } from "@openrig/spec";
import { InspectorPanel } from "./components/InspectorPanel.js";
import { LayerTreePanel } from "./components/LayerTreePanel.js";
import { PoseStrip } from "./components/PoseStrip.js";
import { TopBar } from "./components/TopBar.js";
import { ViewportCanvas } from "./components/ViewportCanvas.js";
import { useEditorStore } from "./store/editorStore.js";

function buildStudioAssetUrls(project: OpenRigProject, cacheBust?: number): Record<string, string> {
  const assetUrls: Record<string, string> = {};
  const suffix = cacheBust !== undefined ? `?v=${cacheBust}` : "";
  for (const [id, def] of Object.entries(project.assets)) {
    assetUrls[id] = `/project/${def.path}${suffix}`;
  }
  return assetUrls;
}

export default function App() {
  const setProject = useEditorStore((s) => s.setProject);
  const applyExternalProject = useEditorStore((s) => s.applyExternalProject);
  const setLiveSyncConnected = useEditorStore((s) => s.setLiveSyncConnected);
  const setStatusMessage = useEditorStore((s) => s.setStatusMessage);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);

  // Connect to local `openrig studio` backend if present
  useEffect(() => {
    let ws: WebSocket | null = null;
    let disposed = false;

    fetch("/api/project")
      .then((r) => {
        if (!r.ok) throw new Error("No studio backend");
        return r.json() as Promise<unknown>;
      })
      .then((raw) => {
        if (disposed) return;
        const project = migrateProject(raw);
        const assetUrls = buildStudioAssetUrls(project);
        setProject(project, assetUrls, `已连接 Studio：${project.meta.name}`);
        setLiveSyncConnected(true);

        const proto = location.protocol === "https:" ? "wss" : "ws";
        ws = new WebSocket(`${proto}://${location.host}/ws`);
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as { type?: string; project?: unknown };
            if (msg.type === "project_updated" && msg.project) {
              const updated = migrateProject(msg.project);
              const refreshedUrls = buildStudioAssetUrls(updated, Date.now());
              applyExternalProject(updated, refreshedUrls);
            }
          } catch {
            // ignore invalid messages
          }
        };
        ws.onclose = () => {
          if (!disposed) setLiveSyncConnected(false);
        };
      })
      .catch(() => {
        if (!disposed) {
          setLiveSyncConnected(false);
          setStatusMessage("独立浏览器模式：可点击「示例立绘」「导入 PSD / PNG」或使用 openrig studio 启动实时工程");
        }
      });

    return () => {
      disposed = true;
      ws?.close();
    };
  }, [applyExternalProject, setLiveSyncConnected, setProject, setStatusMessage]);

  // Global Undo / Redo hotkeys
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === "TEXTAREA") return;
        if (tag === "INPUT") {
          const type = (target as HTMLInputElement).type;
          if (type === "text" || type === "number" || type === "search") return;
        }
      }
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if (k === "y" || (k === "z" && e.shiftKey)) {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [redo, undo]);

  return (
    <div className="flex h-full w-full flex-col">
      <TopBar />
      <main className="flex min-h-0 flex-1 overflow-hidden">
        <LayerTreePanel />
        <ViewportCanvas />
        <InspectorPanel />
      </main>
      <PoseStrip />
    </div>
  );
}
