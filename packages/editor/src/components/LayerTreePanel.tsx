import {
  BlendMode,
  Color4,
  DEFAULT_MULTIPLY_COLOR,
  DEFAULT_SCREEN_COLOR,
  SemanticRole,
} from "@openrig/spec";
import { buildUniformWarpGrid, useEditorStore } from "../store/editorStore.js";

function hasCustomTint(c: Color4 | undefined, def: Color4): boolean {
  if (!c) return false;
  return c.some((v, i) => Math.abs(v - def[i]) > 1e-3);
}

function swatchHex(c: Color4): string {
  const byte = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, "0");
  return `#${byte(c[0])}${byte(c[1])}${byte(c[2])}`;
}

const ROLE_OPTIONS: Array<{ value: SemanticRole; label: string }> = [
  { value: "bg", label: "背景" },
  { value: "hair_back", label: "后发" },
  { value: "body", label: "身体" },
  { value: "neck", label: "脖子" },
  { value: "head", label: "头部/脸" },
  { value: "ear_l", label: "左耳" },
  { value: "ear_r", label: "右耳" },
  { value: "eye_white_l", label: "左眼白" },
  { value: "eye_white_r", label: "右眼白" },
  { value: "pupil_l", label: "左瞳孔" },
  { value: "pupil_r", label: "右瞳孔" },
  { value: "eyelid_l", label: "左睫毛/眼睑" },
  { value: "eyelid_r", label: "右睫毛/眼睑" },
  { value: "eyebrow_l", label: "左眉毛" },
  { value: "eyebrow_r", label: "右眉毛" },
  { value: "mouth", label: "嘴巴" },
  { value: "hair_front_l", label: "左前发" },
  { value: "hair_front_r", label: "右前发" },
  { value: "hair_front_c", label: "中刘海" },
  { value: "accessory", label: "饰品" },
  { value: "custom", label: "未分类" },
];

const BLEND_OPTIONS: Array<{ value: BlendMode; label: string }> = [
  { value: "normal", label: "正常 (Normal)" },
  { value: "multiply", label: "正片叠底 (Multiply)" },
  { value: "screen", label: "滤色 (Screen)" },
  { value: "add", label: "线性减淡 (Add)" },
];

export function LayerTreePanel() {
  const project = useEditorStore((s) => s.project);
  const selectedId = useEditorStore((s) => s.selectedNodeId);
  const setSelected = useEditorStore((s) => s.setSelectedNode);
  const commitOps = useEditorStore((s) => s.commitOps);
  const createDeformer = useEditorStore((s) => s.createDeformer);
  const deleteNode = useEditorStore((s) => s.deleteNode);
  const reorderNode = useEditorStore((s) => s.reorderNode);

  if (!project) {
    return (
      <aside className="panel-surface flex w-[260px] shrink-0 flex-col border-r p-3 text-xs text-[#8f98a8]">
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
    const da = a.type === "mesh" ? a.drawOrder : a.type === "rotation_deformer" ? 1000 : 999;
    const db = b.type === "mesh" ? b.drawOrder : b.type === "rotation_deformer" ? 1000 : 999;
    return db - da;
  });

  const selected = selectedId ? nodeMap.get(selectedId) : undefined;
  const meshOptions = project.nodes.filter((n) => n.type === "mesh" && n.id !== selectedId);

  return (
    <aside className="panel-surface flex w-[260px] shrink-0 flex-col border-r">
      <div className="flex items-center justify-between gap-1 border-b border-[#2e333d] px-2.5 py-2">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-semibold text-[#eceff4]">图层树</span>
          <span className="tabular-nums text-[11px] text-[#8f98a8]">{project.nodes.length}</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="well-control rounded px-1.5 py-0.5 text-[10px] text-[#38bdf8] cursor-pointer"
            onClick={() => createDeformer("warp_deformer", selectedId ?? undefined)}
            title="为当前选中节点创建弯曲变形笼（或新建独立弯曲笼）"
          >
            + 弯曲笼
          </button>
          <button
            type="button"
            className="well-control rounded px-1.5 py-0.5 text-[10px] text-[#f59e0b] cursor-pointer"
            onClick={() => createDeformer("rotation_deformer", selectedId ?? undefined)}
            title="为当前选中节点创建旋转变形器（或新建独立旋转器）"
          >
            + 旋转笼
          </button>
        </div>
      </div>

      <div className="studio-scroll flex-1 overflow-y-auto py-1">
        {sortedNodes.map((node) => {
          const depth = getDepth(node.id);
          const isSel = node.id === selectedId;
          const isMesh = node.type === "mesh";
          const hasMulTint =
            node.type === "mesh" && hasCustomTint(node.multiplyColor, DEFAULT_MULTIPLY_COLOR);
          const hasScrTint =
            node.type === "mesh" && hasCustomTint(node.screenColor, DEFAULT_SCREEN_COLOR);
          const hasTint = hasMulTint || hasScrTint;
          const tintColor =
            node.type === "mesh" && hasMulTint
              ? swatchHex(node.multiplyColor!)
              : node.type === "mesh" && hasScrTint
                ? swatchHex(node.screenColor!)
                : "#f472b6";
          const hasVertexKfs =
            isMesh &&
            project.keyforms.some(
              (k) => k.targetId === node.id && k.property === "vertex_deltas",
            );
          const icon =
            node.type === "mesh"
              ? node.clipTo
                ? "↳"
                : "▪"
              : node.type === "warp_deformer"
                ? "◇"
                : "⟳";

          return (
            <div
              key={node.id}
              role="button"
              tabIndex={0}
              onClick={() => setSelected(node.id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") setSelected(node.id);
              }}
              style={{ paddingLeft: 10 + depth * 12 }}
              className={`group flex items-center justify-between gap-1 border-l-2 py-1 pr-1.5 text-xs cursor-pointer ${
                isSel
                  ? "border-[#38bdf8] bg-[#232934] text-[#eceff4]"
                  : "border-transparent text-[#c8cfd9] hover:bg-[#22262e]"
              }`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className={`shrink-0 text-[10px] ${
                    node.type === "warp_deformer"
                      ? "text-[#38bdf8]"
                      : node.type === "rotation_deformer"
                        ? "text-[#f59e0b]"
                        : "text-[#8f98a8]"
                  }`}
                >
                  {icon}
                </span>
                <span className="truncate">{node.name}</span>
                {hasTint && (
                  <span
                    className="inline-block h-2 w-2 shrink-0 rounded-full border border-[#0c1117]"
                    style={{ background: tintColor }}
                    title="已设置染色"
                  />
                )}
                {hasVertexKfs && (
                  <span
                    className="shrink-0 rounded bg-[#38bdf8]/20 px-1 text-[9px] font-semibold text-[#38bdf8]"
                    title="含顶点关键形"
                  >
                    V
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                {isMesh && (
                  <>
                    <button
                      type="button"
                      title="上移绘制顺序"
                      className="rounded px-1 text-[10px] text-[#8f98a8] opacity-60 hover:text-[#eceff4] group-hover:opacity-100 cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        reorderNode(node.id, "up");
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      title="下移绘制顺序"
                      className="rounded px-1 text-[10px] text-[#8f98a8] opacity-60 hover:text-[#eceff4] group-hover:opacity-100 cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        reorderNode(node.id, "down");
                      }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      title={node.visible ? "隐藏图层" : "显示图层"}
                      className="rounded px-1 text-[11px] text-[#8f98a8] hover:text-[#eceff4] cursor-pointer"
                      onClick={(e) => {
                        e.stopPropagation();
                        commitOps([{ op: "set_visible", nodeId: node.id, visible: !node.visible }]);
                      }}
                    >
                      {node.visible ? "显" : "隐"}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  title="删除节点"
                  className="rounded px-1 text-[11px] text-[#8f98a8] opacity-60 hover:text-rose-400 group-hover:opacity-100 cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteNode(node.id);
                  }}
                >
                  ×
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {selected && (
        <div className="studio-scroll max-h-[300px] space-y-2 overflow-y-auto border-t border-[#2e333d] bg-[#181b20] p-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-medium text-[#eceff4]">
              {selected.type === "mesh"
                ? "图层节点"
                : selected.type === "warp_deformer"
                  ? "弯曲变形笼"
                  : "旋转变形器"}
            </span>
            <span className="text-[10px] text-[#8f98a8]">{selected.id}</span>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#8f98a8]">节点名称</span>
            <input
              type="text"
              className="well-control w-full rounded px-2 py-1 text-xs"
              value={selected.name}
              onChange={(e) => {
                const name = e.target.value;
                if (name.trim()) {
                  commitOps([{ op: "rename_node", nodeId: selected.id, name }]);
                }
              }}
            />
          </label>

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

          {selected.type === "mesh" && (
            <>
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
                <span className="text-[11px] text-[#8f98a8]">混合模式</span>
                <select
                  className="well-control w-full rounded px-2 py-1 text-xs"
                  value={selected.blendMode}
                  onChange={(e) =>
                    commitOps([
                      { op: "set_blend_mode", nodeId: selected.id, blendMode: e.target.value as BlendMode },
                    ])
                  }
                >
                  {BLEND_OPTIONS.map((b) => (
                    <option key={b.value} value={b.value}>
                      {b.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="space-y-1">
                <span className="text-[11px] text-[#8f98a8]">遮罩目标（裁剪到）</span>
                <select
                  className="well-control w-full rounded px-2 py-1 text-xs"
                  value={selected.clipTo?.targetIds[0] ?? ""}
                  onChange={(e) =>
                    commitOps([
                      {
                        op: "set_clip",
                        nodeId: selected.id,
                        clipTo: e.target.value
                          ? { targetIds: [e.target.value], inverted: selected.clipTo?.inverted }
                          : undefined,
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
                {selected.clipTo && selected.clipTo.targetIds.length > 0 && (
                  <label className="flex items-center gap-1.5 pt-0.5 text-[11px] text-[#c8cfd9] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(selected.clipTo.inverted)}
                      onChange={(e) =>
                        commitOps([
                          {
                            op: "set_clip",
                            nodeId: selected.id,
                            clipTo: {
                              targetIds: selected.clipTo!.targetIds,
                              inverted: e.target.checked,
                            },
                          },
                        ])
                      }
                    />
                    <span>反向遮罩 (Inverted)</span>
                  </label>
                )}
              </div>
            </>
          )}

          {selected.type === "warp_deformer" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8f98a8]">列数 (Cols)</span>
                  <input
                    type="number"
                    min={2}
                    max={16}
                    className="well-control w-full rounded px-2 py-1 text-xs tabular-nums"
                    value={selected.cols}
                    onChange={(e) => {
                      const cols = Math.max(2, Math.min(16, Math.round(Number(e.target.value) || 2)));
                      commitOps([
                        {
                          op: "upsert_node",
                          node: {
                            ...selected,
                            cols,
                            controlPoints: buildUniformWarpGrid(selected.bounds, cols, selected.rows),
                          },
                        },
                      ]);
                    }}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8f98a8]">行数 (Rows)</span>
                  <input
                    type="number"
                    min={2}
                    max={16}
                    className="well-control w-full rounded px-2 py-1 text-xs tabular-nums"
                    value={selected.rows}
                    onChange={(e) => {
                      const rows = Math.max(2, Math.min(16, Math.round(Number(e.target.value) || 2)));
                      commitOps([
                        {
                          op: "upsert_node",
                          node: {
                            ...selected,
                            rows,
                            controlPoints: buildUniformWarpGrid(selected.bounds, selected.cols, rows),
                          },
                        },
                      ]);
                    }}
                  />
                </label>
              </div>
              <label className="block space-y-1">
                <span className="text-[11px] text-[#8f98a8]">插值方式</span>
                <select
                  className="well-control w-full rounded px-2 py-1 text-xs"
                  value={selected.interpolation}
                  onChange={(e) =>
                    commitOps([
                      {
                        op: "set_warp_points",
                        nodeId: selected.id,
                        controlPoints: selected.controlPoints,
                        interpolation: e.target.value as "bilinear" | "bicubic",
                      },
                    ])
                  }
                >
                  <option value="bilinear">双线性 (Bilinear)</option>
                  <option value="bicubic">双三次 (Bicubic)</option>
                </select>
              </label>
              <button
                type="button"
                className="well-control w-full rounded px-2 py-1 text-xs cursor-pointer"
                onClick={() =>
                  commitOps(
                    [
                      {
                        op: "set_warp_points",
                        nodeId: selected.id,
                        controlPoints: buildUniformWarpGrid(
                          selected.bounds,
                          selected.cols,
                          selected.rows,
                        ),
                      },
                    ],
                    "已重置变形笼控制点",
                  )
                }
              >
                重置控制点
              </button>
            </>
          )}

          {selected.type === "rotation_deformer" && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8f98a8]">Pivot X</span>
                  <input
                    type="number"
                    className="well-control w-full rounded px-2 py-1 text-xs tabular-nums"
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
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8f98a8]">Pivot Y</span>
                  <input
                    type="number"
                    className="well-control w-full rounded px-2 py-1 text-xs tabular-nums"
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
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8f98a8]">旋转 (°)</span>
                  <input
                    type="number"
                    step={0.5}
                    className="well-control w-full rounded px-1.5 py-1 text-xs tabular-nums"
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
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8f98a8]">缩放 X</span>
                  <input
                    type="number"
                    step={0.05}
                    className="well-control w-full rounded px-1.5 py-1 text-xs tabular-nums"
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
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#8f98a8]">缩放 Y</span>
                  <input
                    type="number"
                    step={0.05}
                    className="well-control w-full rounded px-1.5 py-1 text-xs tabular-nums"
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
                </label>
              </div>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
