# OpenRig

开源、新手友好、AI Agent 原生（Agent-Native）且底层可平滑演进至 Live2D 级别的 2D 动态立绘编辑器与运行时引擎（v0.2）。

> **核心理念**：底层从 Day 1 采用 **ArtMesh + 嵌套 Deformer 树 + N 维 Parameter Keyform 表 + 弹簧阻尼物理 + 接缝 Glue 约束 + WebGL2 离屏遮罩** 的统一求值模型；上层通过可一键 **`Bake`（展开精修）** 的语义修改器（Smart Modifiers）与启发式自动绑定把门槛降到 5 分钟上手，同时让 Coding / 多模态 Agent 能通过 CLI + 14 个正交 MCP 工具 + 多宫格无头渲染对比图实现端到端自动绑定与视觉自检。

## 特性（v0.2）

- **开放、Git 友好的工程协议 (`@openrig/spec`)**：`schemaVersion: "0.4.0"`（兼容读取 v0.1 / v0.2 / v0.3 并提供 `migrateProject` 无损升级），支持 `vertex_deltas` / `drawOrder` / `multiplyColor` / `screenColor` 关键形、节点染色与可逆 `set_tint` 操作、可选非线性缓动曲线元数据（`linear` / `ease_in` / `ease_out` / `ease_in_out` / `step` / cubic-bezier），包含 `GlueConstraint` 接缝约束与 `lip_sync` 口型修改器，提供 31 种可逆原子操作 `SceneOp[]` 与增强型 `validateProject` 诊断。
- **纯数学求值内核 (`@openrig/core`)**：零 DOM 依赖，支持**基于 Alpha 轮廓的纯 TS Delaunay 网格生成**（`generateContourMeshFromRgba`）与矩形子网格、**3D+ N 维布尔格容斥角点自动合成**（`buildCornerSynthesisOps`，向后兼容 2D 四角合成）、**非线性曲线求值**（`evaluateCurve`）及稀疏多维网格最近邻插值、本地空间 `vertex_deltas` 叠加、动态 `drawOrder` 排序与 `multiplyColor` / `screenColor` 染色求值透传（不向子节点继承）、逐层顺序求值的父级变换链（`MeshNode`、`RotationDeformer` 含平移、`M×N WarpDeformer` 双线性 / Catmull-Rom 双三次插值及局部逆变换 `canvasToWarpLocal` / `canvasToMeshLocal`）、**接缝 Glue 约束求解**与自动配对（`createAutoGluePairs`）、固定时间步长（`1/120s`）弹簧阻尼摆物理，以及无 Node 依赖的 13 层程序化演示立绘生成器（`@openrig/core/demo-raw` & `@openrig/core/demo`）。
- **语义积木与一键展开 (`@openrig/modifiers`)**：内置 5 种语义修改器——`breath`（呼吸）、`blink`（眨眼）、`hair_sway`（发丝柔体物理飘动）、`head_parallax`（伪 2.5D 视线与微转头，支持 `mesh` 与 `rotation_deformer` 头部节点）与 `lip_sync`（张嘴/微笑口型与下颌联动），均支持实时 `compile` 与无损 `bakeModifier`（禁止对未启用的修改器执行 Bake）。
- **WebGL2 渲染器与导出 (`@openrig/renderer-webgl`)**：统一预乘 Alpha 防黑边、预乘安全 `u_multiplyColor` / `u_screenColor` 染色 Shader、MaxRects BSSF 纹理图集打包（含浏览器 1px 边缘外扩与超大贴图降级）、保序合批渲染与同遮罩 FBO 复用（`getLastFrameStats()`）、`normal/multiply/screen/add` 混合、离屏 FBO 正/反遮罩（`clipTo`）、跨平台（Windows/macOS/Linux）Chrome/Edge 无头渲染 `renderContactSheet` 与单帧 `renderPoseFrame`（支持 `useAtlas` 开关对比）；提供解耦的 `ParameterDriver` 实时驱动层（鼠标视线、Web Audio 麦克风口型及按需懒加载的 MediaPipe 摄像头面捕，平滑融合且失败自动回退）；一键导出带预设快切胶囊、驱动开关与重置按钮的独立网页/OBS（`?transparent=1`、支持 `?atlas=0/1`）或单文件 HTML 播放器。
- **素材导入、自动绑定与识图辅助 (`@openrig/importers`)**：基于 `ag-psd`（纯 JS，零原生 C++ 依赖）解析分层 PSD（完整继承父图层组 `hidden`/`opacity` 与组作用域剪贴蒙版隔离，Node 与浏览器端共享 `@openrig/importers/psd-common`）与透明 PNG 文件夹（默认自动裁切透明边距并记录 `trimBox`），统一预置 11 项标准参数，导出带编号的 `labeled_overview.png`，提供无 Node 依赖的中英日启发式自动绑定模块（`@openrig/importers/auto-rig`），以及**可选的单图 AI 分割插件接口**（`@openrig/importers/segmentation`，支持插件注册表、`mask`/`rgba`/`bounds` 自动裁切与 `auto-rig` 衔接，核心包零硬编码模型权重或云端 API）。
- **轻量嵌入式 SDK (`@openrig/player`)**：零运行时依赖（不含 React、Zustand、`ag-psd`、`pngjs`、`playwright-core` 或 Node 内置模块）、支持 ESM tree-shaking，封装 `mountOpenRigPlayer` / `createEmbeddedPlayer`、`WebGL2RigRenderer`、图集打包、`RigRuntime` 与 5 个内置修改器，可选 `@openrig/player/drivers` 懒加载摄像头面捕与麦克风口型。
- **原生多端运行时与金标准 Parity 测试 (`runtimes/`)**：提供零第三方依赖的 **Rust**（`runtimes/rust`，纯 `std`）、**Unity C#**（`runtimes/unity`，含 `MonoBehaviour` 与预乘 Alpha 着色器）及 **Godot 4 GDScript**（`runtimes/godot`，含 `Node2D` 与 `gdshader`）运行时，严格对齐 6 步求值流水线，并配备 `runtimes/parity` 标准夹具与金标准 `golden_contact_sheet.png` 跨端误差回归测试（`< 1e-3 px`）。
- **CLI、Studio Server、MCP Server 与 Agent Skill**：
  - `openrig` CLI 提供 10 个子命令：`demo`（支持 `--raw` / `--auto-rig`）、`import`（支持 `--auto-rig`）、`inspect`、`validate`、`migrate`、`apply`、`bake`、`snapshot`、`export`、`studio`。
  - `openrig studio` 提供本地 HTTP API（`GET/PUT /api/project`、`GET /api/validate`、`POST /api/apply`、`POST /api/import-bundle`、`POST /api/export`）与 WebSocket `/ws` 实时热同步。
  - `@openrig/mcp` 暴露 **14 个正交 MCP 工具**（在既有 10 个工具基础上，M5 新增 `scene_inspect_atlas`、`rig_patch_keyform`、`node_set_tint`、`render_pose_frame`，并增强 `scene_inspect` 染色/`vertexCount`/`summary`、`rig_synthesize_corners` 3D+ `axes` 及 `render_contact_sheet` `poseOverrides`/`useAtlas`），配套更新 `skills/openrig-artist/SKILL.md` SOP。
- **可视化工作台 (`@openrig/editor`)**：React + Vite + Tailwind + Zustand，支持独立浏览器模式（一键加载 13 层「示例立绘」、导入 PSD/PNG/`rig.json`、一键「智能绑定」）与 `openrig studio` 实时同步模式（含「单文件导出」）；提供连续拖拽合并的事务级撤销/重做与可撤销 `Bake`、实时工程校验诊断浮窗与点击定位、画布点选图层、`RotationDeformer` 旋转环拖拽、上下文感知 `WarpDeformer` 控制点拖拽、**网格顶点精修模式**（点选 / Shift 加选 / 框选拖拽直接记录 `vertex_deltas` 关键形并自动补种默认零姿态）、**可视化关键形曲线编辑器**（预设与可拖拽 cubic-bezier SVG 控制柄）、**图层染色 (`multiplyColor` / `screenColor`) 控件与图层树徽标**、轮廓优化网格重生成、2D/3D+ 角点自动合成、接缝自动缝合及动态 `PoseStrip` 预设增删。

## 快速开始

```bash
pnpm install

# 全仓类型检查与构建（在沙箱环境下 pnpm 无法读取全局配置时，也可直接用 node 脚本）
pnpm typecheck   # 或: node ./scripts/workspace-run.mjs typecheck
pnpm build       # 或: node ./scripts/workspace-run.mjs build
pnpm test        # 或: node ./node_modules/vitest/vitest.mjs run

# 生成内置 13 层演示工程并启动实时可视化编辑器
pnpm --filter @openrig/cli exec openrig demo ./tmp-demo
pnpm --filter @openrig/cli exec openrig studio ./tmp-demo

# 导入分层 PSD / PNG 文件夹并执行启发式自动绑定与校验
pnpm --filter @openrig/cli exec openrig import ./character.psd -o ./my-rig --auto-rig
pnpm --filter @openrig/cli exec openrig validate ./my-rig

# 将 v0.1 工程迁移至 v0.2
pnpm --filter @openrig/cli exec openrig migrate ./legacy-rig

# 无头渲染 6 姿态对比图（复用本机 Chrome/Edge）
pnpm --filter @openrig/cli exec openrig snapshot ./tmp-demo -o ./tmp-demo/contact_sheet.png

# 导出独立可交互 HTML 播放器（OBS 透明背景请加 ?transparent=1）
pnpm --filter @openrig/cli exec openrig export ./tmp-demo -o ./tmp-demo-player
pnpm --filter @openrig/cli exec openrig export ./tmp-demo -o ./tmp-demo-player.html --single-file
```

## 路线图与规划

当前基线已完成 **M0–M6** 全部路线图里程碑（`SCHEMA_VERSION = "0.4.0"`，9 个 Workspace 包 + 3 个原生运行时），轻量状态看板见 [PLAN.md](PLAN.md)，完整路线图与技术规格见 [docs/roadmap.md](docs/roadmap.md)：

- **M0 → M1**：清理 `@openrig/importers` 工作区链接、补齐 `--single-file` 离线导出与 `vite` 子路径 `base`（M0）；解耦 `ParameterDriver` 并接入浏览器懒加载面捕/音频驱动（M1）。
- **M2**：修复 PSD 组内剪贴作用域、补全 `ParamAngleZ` / `ParamMouth*` / `ParamEyeBall*` 默认参数并增强自动绑定。
- **M3/M4**：扩展 `vertex_deltas` / `drawOrder` 关键形、3D+ 合成与非线性插值曲线（M3）；增加染色 Shader 与纹理图集打包合批（M4）。
- **M5/M6**：强化 Studio 曲线/网格精修与 MCP/Skill 闭环（M5）；落地单图 AI 分割插件、`@openrig/player` 嵌入式 SDK 及原生 Unity/Godot/Rust 运行时对齐（M6）。

## 开源许可

本项目采用 [Apache-2.0](LICENSE) 许可协议。
