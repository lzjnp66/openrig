# OpenRig

开源、新手友好、AI Agent 原生（Agent-Native）且底层可平滑演进至 Live2D 级别的 2D 动态立绘编辑器与运行时引擎。

> **核心理念**：底层从 Day 1 采用 **ArtMesh + 嵌套 Deformer 树 + N 维 Parameter Keyform 表 + 弹簧阻尼物理 + WebGL2 离屏遮罩** 的统一求值模型；上层通过可一键 **`Bake`（展开精修）** 的语义修改器（Smart Modifiers）把门槛降到 5 分钟上手，同时让 Coding / 多模态 Agent 能通过 CLI + MCP + 多宫格无头渲染对比图实现端到端自动绑定与视觉自检。

## 特性（v0.1）

- **开放、Git 友好的工程协议 (`@openrig/spec`)**：`rig.json` + 分层 PNG，扁平节点表 + `parentId` 树结构，Zod 强校验与可逆原子操作 `SceneOp[]`。
- **纯数学求值内核 (`@openrig/core`)**：零 DOM 依赖，支持自动细分子网格、N 维线性关键形插值、嵌套 `RotationDeformer` 与 `M×N WarpDeformer`（双线性 / Catmull-Rom 双三次插值）、固定时间步长弹簧阻尼摆物理，内置 12 层程序化二次元演示立绘生成器。
- **语义积木与一键展开 (`@openrig/modifiers`)**：内置 `breath`（呼吸）、`blink`（眨眼）、`hair_sway`（发丝柔体物理飘动）、`head_parallax`（伪 2.5D 视线与微转头），均支持实时 `compile` 与无损 `bake`。
- **WebGL2 渲染器与导出 (`@openrig/renderer-webgl`)**：统一预乘 Alpha 防黑边、`normal/multiply/screen/add` 混合、离屏 FBO 正/反遮罩（`clipTo`）、复用本机 Chrome 的无头六宫格对比图渲染、一键导出独立网页/OBS 播放器。
- **素材导入与识图辅助 (`@openrig/importers`)**：基于 `ag-psd`（纯 JS，零原生 C++ 依赖）解析分层 PSD 与透明 PNG 文件夹，自动导出带编号的 `labeled_overview.png` 辅助多模态 Agent 识层。
- **CLI、MCP Server 与 Agent Skill**：提供 `openrig` CLI、8 个正交 MCP 工具及 `skills/openrig-artist/SKILL.md`，支持 `openrig studio` 文件监听与 WebSocket 实时热更新。
- **可视化工作台 (`@openrig/editor`)**：React + Vite + Tailwind + Zustand，默认「新手积木模式」，一键切入「高级网格模式」拖拽 `WarpDeformer` 控制点与执行 `Bake`。

## 快速开始

```bash
pnpm install
pnpm -r build
pnpm -r test

# 生成内置 12 层演示工程并启动实时可视化编辑器
pnpm --filter @openrig/cli exec openrig demo ./tmp-demo
pnpm --filter @openrig/cli exec openrig studio ./tmp-demo

# 无头渲染 6 姿态对比图（复用本机 Chrome/Edge）
pnpm --filter @openrig/cli exec openrig snapshot ./tmp-demo -o ./tmp-demo/contact_sheet.png

# 导出独立可交互 HTML 播放器
pnpm --filter @openrig/cli exec openrig export ./tmp-demo -o ./tmp-demo-player
```

## 开源许可

本项目采用 [Apache-2.0](LICENSE) 许可协议。
