# OpenRig M0–M6 技术路线图与演进规格（Roadmap）

> 返回看板：[../PLAN.md](../PLAN.md) · 项目入口：[../README.md](../README.md) · 架构说明：[../ARCHITECTURE.md](../ARCHITECTURE.md)

---

## 第一部分：v0.2.0 基线与代码审计积压（Verified Code Backlog）

### 1.1 已验证基线（v0.2.0）

- **版本与提交**：`v0.2.0`（commit `cac1599`：`feat: release OpenRig Studio v0.2.0 across spec, core, importers, modifiers, renderer, cli, mcp and editor`）。
- **Workspace 构成（8 个包 + 1 个 Skill）**：
  - `@openrig/spec`（`packages/spec`）：IR schema `v0.2.0`、`migrateProject`、30 种 `SceneOp`、`validateProject`
  - `@openrig/core`（`packages/core`）：`RigRuntime`、`generateContourMeshFromRgba`、`buildCornerSynthesisOps`、`canvasToWarpLocal`、`createAutoGluePairs`、`PhysicsEngine`、`@openrig/core/demo-raw`、`@openrig/core/demo`
  - `@openrig/modifiers`（`packages/modifiers`）：`breath`、`blink`、`hair_sway`、`head_parallax`、`lip_sync`（`compile` + `bakeModifier` `< 1e-3 px` 对齐）
  - `@openrig/importers`（`packages/importers`）：`ag-psd` PSD 导入、PNG 文件夹自动裁切导入、`labeled_overview.png`、`@openrig/importers/auto-rig`
  - `@openrig/renderer-webgl`（`packages/renderer-webgl`）：`WebGL2RigRenderer`、`renderContactSheet` / `renderPoseFrame`、`exportStandalonePlayer`、`createEmbeddedPlayer`
  - `@openrig/editor`（`packages/editor`）：React + Vite + Tailwind + Zustand 工作台（浏览器独立模式 + `openrig studio` WebSocket 实时同步）
  - `@openrig/cli`（`packages/cli`）：`openrig` CLI（10 个子命令）与本地 HTTP/WS Studio 服务
  - `@openrig/mcp`（`packages/mcp`）：stdio MCP 服务（10 个正交 Agent 工具）
  - `skills/openrig-artist/SKILL.md`：Agent 自动绑定与视觉自检标准 SOP
- **测试基线**：Vitest **9 files / 47 tests** 全部通过：
  - `packages/spec/test/spec.test.ts`（7 tests）
  - `packages/core/test/core.test.ts`（8 tests）
  - `packages/importers/test/importers.test.ts`（6 tests）
  - `packages/modifiers/test/modifiers.test.ts`（5 tests）
  - `packages/renderer-webgl/test/renderer.test.ts`（5 tests）
  - `packages/editor/test/editorStore.test.ts`（8 tests）
  - `packages/cli/test/cli.test.ts`（3 tests）
  - `packages/cli/test/v02-acceptance.test.ts`（3 tests）
  - `packages/mcp/test/mcp.e2e.test.ts`（2 tests）

### 1.2 已核实代码积压项（5 项）

| # | 目标里程碑 | 精确代码位置 | 根因与现状证据 | 计划修复方案 |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **M0** | `packages/editor/node_modules/@openrig/importers` | 离线沙箱环境下手工落盘的普通目录 shim（无 NTFS `Junction` 链接属性，且受根目录 `.gitignore` 忽略），与同级 `@openrig/core`、`@openrig/spec` 等 workspace Junction 不一致 | 在联网环境执行 `pnpm install` 清除离线 shim，恢复标准 pnpm workspace Junction 链接 |
| 2 | **M0** | `packages/renderer-webgl/src/exporter.ts:150`（及 `:46-49`、`:152`） | `exportStandalonePlayer` 生成的 `index.html` 通过 `fetch("./rig.json")` 加载工程并以 `./${def.path}` 引用外部资源，Windows 下双击 `file://` 打开会触发浏览器 CORS 拦截 | 增加 `--single-file` 单文件内联导出模式，将 `rig.json`、`player.js` 与默认/图层资源内联为 Data URL，实现双击离线即开 |
| 3 | **M0** | `packages/editor/vite.config.ts:5-22` | `defineConfig` 未设置 `base`（默认 `"/"`），部署至 GitHub Pages 子路径 `/openrig/` 时静态资源 404 | 配置 `base: process.env.VITE_BASE_PATH ?? "./"`，同时兼容 GitHub Pages `/openrig/` 与 `openrig studio` 根路径 `/` |
| 4 | **M2** | `packages/importers/src/psd.ts:106-126`、`:147,173,190,194-196`、`:209-216`（及 `packages/editor/src/psdBrowser.ts:39-91`） | `collectLeafLayers` 扁平化递归图层树后仅用单一 `lastBaseNodeId` 绑定剪贴蒙版，存在跨图层组错误剪贴风险；`psd.ts:209-216` 仅预置 6 个默认参数，缺少 `ParamAngleZ`、`ParamMouthOpenY`、`ParamMouthForm`、`ParamEyeBallX`、`ParamEyeBallY` | 将剪贴作用域严格限定在所属 PSD 图层组内（Node 端与浏览器端 `psdBrowser.ts` 同步改造），并补全 11 个标准基础参数 |
| 5 | **M3 / M4** | `packages/spec/src/schema.ts:145-152` & `packages/renderer-webgl/src/renderer.ts:23-50`、`:203-220` | `KeyformPropertySchema` 仅支持 `"position" \| "rotation" \| "scale" \| "opacity" \| "warp_deltas"`，缺少 `"vertex_deltas"` 与 `"drawOrder"`（M3）；`FRAG_MESH_SRC` 缺少 `u_multiplyColor` / `u_screenColor` 染色 uniform，且 `WebGL2RigRenderer.uploadTexture` 按资源逐一创建 `WebGLTexture` 而无纹理图集打包（M4） | M3 在 `@openrig/spec` 与 `@openrig/core` 补齐 `vertex_deltas`/`drawOrder` 与非线性曲线；M4 在 `@openrig/renderer-webgl` 实现染色 Shader 与图集打包合批 |

---

## 第二部分：M0–M6 里程碑详细规格（M0 → M1 → M2 → M3/M4 → M5/M6）

### M0：工程卫生与开箱交付（Next Up）

- **目标与价值**：消除 `v0.2.0` 的本地/浏览器分发摩擦，确保新贡献者拉仓 `pnpm install` 一次通过、美术/观众在 Windows 下双击导出 HTML 零配置运行、Editor 可直接发布到 GitHub Pages `/openrig/`。
- **涉及包与代码落点**：
  - `packages/editor/node_modules/@openrig/importers`（依赖链接卫生）
  - `packages/renderer-webgl/src/exporter.ts`（`exportStandalonePlayer`）、`packages/cli/src/commands.ts`（`export` 子命令 `--single-file` 参数）
  - `packages/editor/vite.config.ts`（`base` 配置）
- **架构与接口约束**：
  - `exportStandalonePlayer(projectDir, outputDir, options?: { singleFile?: boolean })` 必须保持双参数调用向后兼容，默认目录导出与 `--single-file` 单文件内联共存；内联 HTML 仍通过 `escapeEmbeddedJson` 转义防止 `</script>` 注入，并继续支持 `?transparent=1` OBS 透明模式。
  - `packages/editor/vite.config.ts` 采用 `base: process.env.VITE_BASE_PATH ?? "./"`，确保 `openrig studio`（`packages/cli/src/studio-server.ts`）本地 `/` 代理 `/api`、`/project`、`/ws` 不受影响，同时支持构建 GitHub Pages `/openrig/` 产物。
- **自动化与人工验收标准**：
  - 自动化：在联网环境执行 `pnpm install` 后验证 `packages/editor/node_modules/@openrig/importers` 为 workspace Junction；补充单测验证 `--single-file` 产物不含外部 `fetch("./rig.json")` 且 `openrig export --single-file` 退出码为 `0`；验证 `VITE_BASE_PATH=/openrig/ pnpm --filter @openrig/editor build` 生成正确子路径资源引用；全量 `pnpm typecheck && pnpm build && pnpm test` 通过。
  - 人工：Windows 文件资源管理器直接双击单文件导出 `index.html`（`file://` 协议），角色正常渲染且控制台无 CORS 报错；预设胶囊与 `?transparent=1` 正常工作。
- **明确的非目标**：不引入 Electron/Tauri 桌面壳，不改动 `@openrig/spec` schema 或 `@openrig/core` 求值语义。

---

### M1：实时驱动与交互层

- **目标与价值**：让导出播放器与 Studio 工作台具备摄像头面部追踪、视线跟随与麦克风口型驱动能力，同时严守求值内核零浏览器/零重型 ML 依赖的架构边界。
- **涉及包与代码落点**：
  - `@openrig/core`：`packages/core/src/runtime.ts`（`RigRuntime.step` 仅接收归一化参数覆盖，保持零 DOM / 零 ML）
  - `@openrig/renderer-webgl`：`packages/renderer-webgl/src/browser-entry.ts`（`createEmbeddedPlayer`、`LiveLoopHandle`）、新增浏览器驱动适配模块
  - `@openrig/editor`：`packages/editor/src/components/ViewportCanvas.tsx`、状态控制面板
- **架构与接口约束**：
  - **`ParameterDriver` 解耦契约**：在浏览器宿主侧（`@openrig/renderer-webgl` 浏览器入口 / `@openrig/editor`）定义统一接口（例如 `connect() / sample(dt) => Record<string, number> / dispose()`），输出归一化标准参数（`ParamAngleX/Y/Z`、`ParamEyeLOpen/ROpen`、`ParamEyeBallX/Y`、`ParamMouthOpenY/Form` 等）后，仅通过 `RigRuntime.step(dt, overrides, autoAnimate)` 注入。
  - **`@openrig/core` 零 DOM、零 ML 硬约束**：`@openrig/core` 与 `@openrig/modifiers` 严禁直接或间接 import `window`、`navigator.mediaDevices`、MediaPipe 或任何 WebWorker/WASM 推理库。
  - **MediaPipe 浏览器懒加载**：MediaPipe `FaceLandmarker` 与麦克风 `AudioContext` 分析器必须在用户显式启用追踪时才通过动态 `import()` 按需加载，未开启追踪时零网络/包体积开销，失败时优雅回退至鼠标跟随与待机呼吸。
- **自动化与人工验收标准**：
  - 自动化：新增纯 TS 驱动融合/平滑滤波单测（在 Node 环境模拟 `ParameterDriver` 帧输入验证参数限幅与平滑）；构建产物检查 `@openrig/core` 与 `@openrig/modifiers` 的 `dist/` 不含 DOM/MediaPipe 引用；开启 MediaPipe 懒加载 chunk 拆分验证。
  - 人工：在浏览器中打开 Studio / 导出播放器，点击开启摄像头面捕与麦克风口型驱动，验证眨眼、转头、张嘴联动流畅且关闭后正确释放摄像头/麦克风设备权限。
- **明确的非目标**：不在 Node CLI / MCP 无头环境中运行摄像头或麦克风采集；不训练自定义端侧神经网络模型。

---

### M2：美术管线与 PSD 兼容性

- **目标与价值**：解决复杂多层分组 PSD 导入时的错误剪贴问题，补齐口型/歪头/眼珠联动所需的标准默认参数，提升现实画师立绘开箱绑定成功率。
- **涉及包与代码落点**：
  - `@openrig/importers`：`packages/importers/src/psd.ts`（`collectLeafLayers`、`importPsdToProject`）、`packages/importers/src/auto-rig.ts`（`inferSemanticRole`、`suggestAutoRigOps`）
  - `@openrig/editor`：`packages/editor/src/psdBrowser.ts`（`importPsdInBrowser` 与 `psd.ts` 保持组作用域剪贴与默认参数完全一致）
- **架构与接口约束**：
  - **组内作用域剪贴解析**：重构图层树遍历，记录每个图层所属分组栈；PSD 剪贴蒙版（`layer.clipping`）只允许吸附同一父组内紧邻的下方非剪贴同级图层（或组内基底节点），遇到分组边界自动重置 `lastBaseNodeId`，彻底杜绝跨组剪贴污染。
  - **补全默认参数集**：在 `packages/importers/src/psd.ts:209-216` 及 `packages/editor/src/psdBrowser.ts` 原有 6 个参数基础上，补齐 `ParamAngleZ`（`[-30, 30]`）、`ParamMouthOpenY`（`[0, 1]`）、`ParamMouthForm`（`[-1, 1]`）、`ParamEyeBallX`（`[-1, 1]`）、`ParamEyeBallY`（`[-1, 1]`），与 `@openrig/importers/auto-rig` 及 `editorStore.ts` 口型参数对齐。
  - 保持现有 `trimBox`、`labeled_overview.png` 与 `suggestAutoRigOps` 幂等输出接口不变。
- **自动化与人工验收标准**：
  - 自动化：在 `packages/importers/test/importers.test.ts` 新增嵌套分组 PSD 测试用例（构造「A 组基底 + B 组首层带 `clipping: true`」场景，断言不发生跨组 `clipTo` 绑定），并验证导入工程包含完整 11 个默认参数；同步覆盖 `psdBrowser.ts` 对等逻辑测试。
  - 人工：用多组复杂结构 PSD 导入 Studio，检查图层树 `clipTo` 关系与自动绑定结果无错位遮罩。
- **明确的非目标**：暂不支持 PSD 智能对象（Smart Object）非破坏性滤镜解析、矢量形状栅格化以外的复杂图层样式（如外发光/斜面浮雕）。

---

### M3：核心变形与曲线精度（M3/M4 演进阶段）

- **目标与价值**：补齐 Live2D 级精细微表情与图层动态排序能力，支持逐顶点关键形、运行时 `drawOrder` 切换、3D+ 多维参数自动补角与非线性缓动曲线。
- **涉及包与代码落点**：
  - `@openrig/spec`：`packages/spec/src/schema.ts`（`KeyformPropertySchema`、`KeyformValueSchema`、`KeyformBindingSchema`）、`packages/spec/src/migrate.ts`（`migrateProject`）、`packages/spec/src/validate.ts`、`packages/spec/src/operations.ts`
  - `@openrig/core`：`packages/core/src/interpolator.ts`（N 维插值与曲线求值）、`packages/core/src/runtime.ts`（`buildEvalStepMap`、`EvaluatedMesh.drawOrder`）、`packages/core/src/mesh.ts`
- **架构与接口约束**：
  - **Schema 扩展与无损迁移**：在 `KeyformPropertySchema`（`packages/spec/src/schema.ts:145-152`）新增 `"vertex_deltas"` 与 `"drawOrder"`，并为 `KeyformBindingSchema` 引入可选非线性曲线元数据（如 `curve?: "linear" | "ease_in_out" | [number, number, number, number]`），同步升级 `SCHEMA_VERSION` 并在 `migrateProject` 中保证 `v0.1` / `v0.2` 工程无损读入。
  - **向后兼容求值**：`@openrig/core` 扩展 N 维多线性插值至 3D+ 角点自动合成（`buildCornerSynthesisOps` 泛化）与参数曲线映射，同时严格保持既有 2D 线性插值、稀疏网格最近轴回退及 `MeshData` 顶点索引稳定性。
  - `validateProject` 需校验 `vertex_deltas` 数组长度与目标网格顶点数一致、`drawOrder` 关键形值为有限数值。
- **自动化与人工验收标准**：
  - 自动化：`packages/spec/test/spec.test.ts` 覆盖 `v0.1`/`v0.2` → 新版本 `migrateProject` 无损迁移与 `vertex_deltas`/`drawOrder` 校验；`packages/core/test/core.test.ts` 覆盖 `vertex_deltas` 顶点叠加、`drawOrder` 插值排序（如手臂前/后切换）、3D 参数角点合成及非线性曲线数值精度断言。
  - 人工：构造手部前后切换（`drawOrder`）与嘴角局部微调（`vertex_deltas`）工程，渲染多姿态 `contact_sheet.png` 目视确认无接缝撕裂或排序闪烁。
- **明确的非目标**：不包含像素级骨骼蒙皮权重自动刷涂工具（归入 M5 编辑器交互）。

---

### M4：渲染管线与性能优化（M3/M4 演进阶段）

- **目标与价值**：提供原生乘色/滤色染色（Multiply / Screen Color）与纹理图集（Texture Atlas）合批渲染，在复杂百图层工程中显著降低 WebGL Draw Call 与显存切换开销。
- **涉及包与代码落点**：
  - `@openrig/spec`：`packages/spec/src/schema.ts`（节点/关键形可选 `multiplyColor` / `screenColor` RGBA 字段）与 `migrate.ts`
  - `@openrig/core`：`packages/core/src/types.ts`、`packages/core/src/runtime.ts`（在 `EvaluatedMesh` 传递染色参数）
  - `@openrig/renderer-webgl`：`packages/renderer-webgl/src/renderer.ts`（`FRAG_MESH_SRC`、`WebGL2RigRenderer.uploadTexture` / 图集打包与 UV 重映射）、`packages/renderer-webgl/src/exporter.ts`
- **架构与接口约束**：
  - **预乘 Alpha 安全着色器**：在 `FRAG_MESH_SRC`（`packages/renderer-webgl/src/renderer.ts:23-50`）引入 `uniform vec4 u_multiplyColor;`（默认 `[1, 1, 1, 1]`）与 `uniform vec4 u_screenColor;`（默认 `[0, 0, 0, 0]`），在预乘 Alpha 空间下正确还原并计算染色再输出，确保未染色图层像素输出与 `v0.2.0` 完全一致。
  - **纹理图集打包与 FBO 遮罩对齐**：在 `WebGL2RigRenderer` 支持将多张立绘部件打包至共享图集纹理（MaxRects / Bin Packing）并重映射 `uvs` 到子矩形区域，同时保证离屏 FBO `clipTo` 正/反遮罩 pass 与合批状态切换零回归。
- **自动化与人工验收标准**：
  - 自动化：`packages/renderer-webgl/test/renderer.test.ts` 新增图集 UV 重映射与 bin-packing 单元测试，以及 `multiplyColor`/`screenColor` 默认值零回归与着色对比测试；通过 `renderPoseFrame` 生成金标准对比帧确认 FBO `clipTo` 遮罩在图集模式下像素一致。
  - 人工：在多图层复杂立绘下测试染色（如暗部压暗、脸红滤色）与图集开启前后帧率及 Draw Call 统计对比。
- **明确的非目标**：不引入 WebGPU 后端（当前统一以 WebGL2 为渲染基线）；不改变 `clipTo` 多重叠加语义。

---

### M5：编辑器与 Agent 生态（M5/M6 生态阶段）

- **目标与价值**：把 M2–M4 的底层能力转化为低门槛的可视化精修体验，并强化 MCP + Agent Skill 端到端自动绑定与视觉闭环迭代效率。
- **涉及包与代码落点**：
  - `@openrig/editor`：`packages/editor/src/components/ViewportCanvas.tsx`、`packages/editor/src/components/InspectorPanel.tsx`、`packages/editor/src/components/LayerTreePanel.tsx`、`packages/editor/src/store/editorStore.ts`
  - `@openrig/mcp`：`packages/mcp/src/tools.ts`、`packages/mcp/src/server.ts`
  - `skills/openrig-artist/SKILL.md`
- **架构与接口约束**：
  - **交互式精修**：支持在 `ViewportCanvas.tsx` 直接点选/框选并拖拽网格顶点记录 `vertex_deltas` 关键形，在 `InspectorPanel.tsx` 可视化编辑关键形曲线与 `multiplyColor`/`screenColor`，所有交互必须保持既有的连续拖拽撤销合并（transaction undo/redo）机制。
  - **Agent 闭环增强**：扩展 `@openrig/mcp` 工具集支持新关键形/染色/图集检查与操作，更新 `skills/openrig-artist/SKILL.md` SOP 引导多模态 Agent 结合 `labeled_overview.png` 与 `contact_sheet.png` 自动精修。
- **自动化与人工验收标准**：
  - 自动化：`packages/editor/test/editorStore.test.ts` 覆盖顶点关键形拖拽撤销/重做与染色属性状态同步；`packages/mcp/test/mcp.e2e.test.ts` 覆盖新 MCP 工具端到端调用与 `rig.json` 校验通过。
  - 人工：使用 Studio 完成一次「PSD 导入 → 自动绑定 → 曲线/顶点微调 → 导出单文件播放器」全流程操作；使用 Agent 按 `SKILL.md` 走通全自动绑定与姿态图审查。
- **明确的非目标**：不开发多人在线协作编辑后端或云端账号/资产商店系统。

---

### M6：生态扩展与多端运行时（M5/M6 生态阶段，严格限定 3 项）

- **目标与价值**：打通「单图零分层直接入模」「前端应用一键集成」「原生游戏引擎跨端一致性运行」三项核心生态出口。
- **严格范围清单（仅限以下 3 项）**：
  1. **单图 AI 分割插件（`@openrig/importers`）**：定义可选的图像分割插件接口，将单张完整立绘自动拆分为带 `trimBox` 的语义分层 PNG 资产并输出标准 `rig.json`，无缝衔接 `auto-rig`（`@openrig/importers/auto-rig`）。
  2. **`@openrig/player` 轻量嵌入式 npm SDK**：将 `createEmbeddedPlayer`（`packages/renderer-webgl/src/browser-entry.ts`）、`WebGL2RigRenderer`、`@openrig/core` 与 `@openrig/modifiers` 打包为可 tree-shake、零编辑器依赖的独立 npm 包 `@openrig/player`，供 Web 应用 / 互动页面直接 `npm install` 嵌入。
  3. **原生 Unity / Godot / Rust 运行时与一致性测试**：基于 `@openrig/spec` 规范实现 Unity（C#）、Godot（GDScript/GDExtension）及 Rust 原生运行时求值器，并建立以金标准 `contact_sheet.png` 与逐帧几何/像素误差为基准的跨引擎 Parity 测试套件。
- **涉及包与代码落点**：
  - `packages/importers/src/`（单图分割插件抽象与注册入口）
  - 新增 `packages/player/`（`@openrig/player` SDK 导出与构建配置）
  - 原生运行时目录（如 `runtimes/unity`、`runtimes/godot`、`runtimes/rust`）及跨端 Parity 测试夹具
- **架构与接口约束**：
  - 单图 AI 分割必须作为 `@openrig/importers` 的**可选插件**接入，不把重型推理模型或云端 API 硬编码进核心包。
  - `@openrig/player` 禁止依赖 React、Zustand、`ag-psd` 或任何 Node 内置模块，确保浏览器包体积最小化。
  - 所有原生运行时必须严格对齐 `@openrig/spec` 求值顺序（`ARCHITECTURE.md` 中的 6 步 Evaluation Pipeline）。
- **自动化与人工验收标准**：
  - 自动化：单图分割插件 mock 测试（验证分层 PNG + `trimBox` + `validateProject` 通过）；`@openrig/player` 独立构建与无编辑器依赖校验测试；Unity / Godot / Rust 运行时与 `@openrig/core` + `@openrig/renderer-webgl` 在标准测试工程上的关键帧顶点误差与 `contact_sheet.png` 像素 Parity 回归测试通过。
  - 人工：在独立最小 Vite 示例项目中通过 `@openrig/player` 渲染演示立绘；在 Unity / Godot 示例场景中加载同一个 `rig.json` 对比运动轨迹与遮罩效果一致。
- **明确的非目标（Explicit Non-Goals）**：
  - **明确不包含桌面透明挂件 / 壁纸播放器嵌入**（不在 M6 及本路线图范围内实施桌面透明置顶挂件、动态壁纸宿主或系统托盘播放器集成）。
  - 不包含闭源商业引擎专有加密格式绑定。

---

## 第三部分：版本演进红线（Version Evolution Redlines）

任何向主干提交的里程碑演进代码，必须无条件满足以下三条红线：

1. **Schema 演进红线（`migrateProject` + 单元测试）**
   - 凡涉及 `@openrig/spec`（`packages/spec/src/schema.ts`）的字段增删、结构调整或版本升级，**必须**同步实现无损升级函数 `migrateProject`（`packages/spec/src/migrate.ts`），并在 `packages/spec/test/spec.test.ts` 中提供从旧版（`v0.1` / `v0.2`）工程迁移的单元测试，确保旧工程 100% 向后兼容可读。
2. **修改器奇偶校验红线（`compile` vs `bakeModifier` `< 1e-3 px`）**
   - 凡在 `@openrig/modifiers` 新增或修改任何 Smart Modifier，**必须**在 `packages/modifiers/test/modifiers.test.ts` 中补充 `compile`（实时编译）与 `bakeModifier`（静态展开）之间的数值一致性回归测试，验证任意测试姿态下所有网格顶点位置误差严格 **`< 1e-3 px`**。
3. **资产与密钥安全红线**
   - 严禁向 Git 仓库历史提交任何未获开源/测试授权的商业 PSD 美术资产（测试夹具应继续使用 `@openrig/core/demo-raw` 等程序化合成资产或明确授权的轻量样本）。
   - 严禁在代码、配置文件、文档、测试夹具或提交记录中写入任何明文密钥、API Token（如 `sk-`、`AIza`、`ghp_`、`Bearer ` 等）或私有服务凭证。
