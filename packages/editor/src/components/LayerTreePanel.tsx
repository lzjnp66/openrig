import { SemanticRole } from "@openrig/spec";
import { useEditorStore } from "../store/editorStore.js";

const ROLE_OPTIONS: Array<{ value: SemanticRole; label: string }> = [
  { value: "bg", label: "背景" },
  { value: "hair_back", label: "后发" },
  { value: "body", label: "身体" },
  { value: "head", label: "头部/脸" },
  { value: "eye_white_l", label: "左眼白" },
  { value: "eye_white_r", label: "右眼白" },
  { value: "pupil_l", label: "左瞳孔" },
  { value: "pupil_r", label: "右瞳孔" },
  { value: "eyelid_l", label: "左睫毛/眼睑" },
  { value: "eyelid_r", label: "右睫毛/眼睑" },
  { value: "mouth", label: "嘴巴" },
  { value: "hair_front_l", label: "左前发" },
  { value: "hair_front_r", label: "右前发" },
  { value: "accessory", label: "饰品" },
  { value: "custom", label: "未分类" },
];

export function LayerTreePanel() {
  const project = useEditorStore((s) => s.project);
  const selectedId = useEditorStore((s) => s.selectedNodeId);
  const setSelected = useEditorStore((s) => s.setSelectedNode);
  const commitOps = useEditorStore((s) => s.commitOps);

  if (!project) {
    return (
      <aside className="panel-surface flex w-[248px] shrink-0 flex-col border-r p-3 text-xs text-[#8f98a8]">
        暂无图层
      </aside>
    );
  }

  const nodeMap = new Map(project.nodes.map((n) => [n.id, n]));
  const getDepth = (id: string): number => {
    let d = 0;
    let cur = nodeMap.get(id)?.parentId ?? null;
    const seen = new Set([id]);
    while (cur && !seen.has(cur) && d < 6) {
      seen.add(cur);
      d++;
      cur = nodeMap.get(cur)?.parentId ?? null;
    }
    return d;
  };

  const sortedNodes = [...project.nodes].sort((a, b) => {
    const da = a.type === "mesh" ? a.drawOrder : 999;
    const db = b.type === "mesh" ? b.drawOrder : 999;
    return db - da;
  });

  const selected = selectedId ? nodeMap.get(selectedId) : undefined;
  const meshOptions = project.nodes.filter((n) => n.type === "mesh" && n.id !== selectedId);

  return (
    <aside className="panel-surface flex w-[248px] shrink-0 flex-col border-r">
      <div className="flex items-center justify-between border-b border-[#2e333d] px-3 py-2">
        <span className="text-xs font-semibold text-[#eceff4]">图层与变形树</span>
        <span className="tabular-nums text-[11px] text-[#8f98a8]">{project.nodes.length}</span>
      </div>

      <div className="studio-scroll flex-1 overflow-y-auto py-1">
        {sortedNodes.map((node) => {
          const depth = getDepth(node.id);
          const isSel = node.id === selectedId;
          const isMesh = node.type === "mesh";
          return (
            <div
              key={node.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelected(node.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") setSelected(node.id);
              }}
              style={{ paddingLeft: 10 + depth * 14 }}
              className={`flex items-center justify-between gap-1.5 border-l-2 py-1.5 pr-2 text-xs cursor-pointer ${
                isSel
                  ? "border-[#38bdf8] bg-[#232934] text-[#eceff4]"
                  : "border-transparent text-[#c8cfd9] hover:bg-[#22262e]"
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="text-[10px] text-[#8f98a8]">
                  {isMesh ? (node.clipTo ? "↳" : "▪") : "◇"}
                </span>
                <span className="truncate">{node.name}</span>
              </div>
              {isMesh && (
                <button
                  type="button"
                  title={node.visible ? "隐藏图层" : "显示图层"}
                  className="shrink-0 rounded px-1 text-[11px] text-[#8f98a8] hover:text-[#eceff4] cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    commitOps([{ op: "set_visible", nodeId: node.id, visible: !node.visible }]);
                  }}
                >
                  {node.visible ? "显" : "隐"}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {selected && selected.type === "mesh" && (
        <div className="space-y-2 border-t border-[#2e333d] bg-[#181b20] p-3 text-xs">
          <div className="font-medium text-[#eceff4]">{selected.name}</div>
          <label className="block space-y-1">
            <span className="text-[11px] text-[#8f98a8]">父级节点</span>
            <select
              className="well-control w-full rounded px-2 py-1 text-xs"
              value={selected.parentId ?? ""}
              onChange={(e) =>
                commitOps([
                  { op: "set_parent", nodeId: selected.id, parentId: e.target.value || null },
                ])
              }
            >
              <option value="">无（根层级）</option>
              {project.nodes
                .filter((n) => n.id !== selected.id)
                .map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-[#8f98a8]">语义标签</span>
            <select
              className="well-control w-full rounded px-2 py-1 text-xs"
              value={selected.semanticRole ?? "custom"}
              onChange={(e) =>
                commitOps([
                  { op: "set_role", nodeId: selected.id, semanticRole: e.target.value as SemanticRole },
                ])
              }
            >
              {ROLE_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-[#8f98a8]">遮罩目标（裁剪到）</span>
            <select
              className="well-control w-full rounded px-2 py-1 text-xs"
              value={selected.clipTo?.targetIds[0] ?? ""}
              onChange={(e) =>
                commitOps([
                  {
                    op: "set_clip",
                    nodeId: selected.id,
                    clipTo: e.target.value ? { targetIds: [e.target.value] } : undefined,
                  },
                ])
              }
            >
              <option value="">无遮罩</option>
              {meshOptions.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </aside>
  );
}
