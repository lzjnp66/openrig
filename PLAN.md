# OpenRig 开发路线图看板（Planning Kanban）

> **当前基线**：`v0.2.0` + `M0`–`M6`（`273cdb4` 基线上完成全部路线图里程碑 M0–M6，`SCHEMA_VERSION = "0.4.0"`）
> 详细技术规格、代码审计积压与版本演进红线见 [docs/roadmap.md](./docs/roadmap.md)。

## 当前已验证基线

- **Workspace 构建**：9 个包全部构建通过（`@openrig/spec`、`@openrig/core`、`@openrig/modifiers`、`@openrig/importers`、`@openrig/renderer-webgl`、`@openrig/player`、`@openrig/cli`、`@openrig/mcp`、`@openrig/editor`）、Agent SOP `skills/openrig-artist/SKILL.md` 及 3 个原生运行时（`runtimes/{rust,unity,godot}`）。
- **测试基线**：Vitest **13 files / 83 tests** 全量通过（`spec` 9 / `core` 14 / `importers` 9 / `modifiers` 5 / `renderer-webgl` 12+5 / `player` 2 / `editor` 12+1 / `cli` 3+3 / `mcp` 3 / `parity` 5，含 Unity C# `dotnet` 离线跑通）；另独立验证 **Rust** `cargo test --offline` 通过（`maxVertexErr=9.09e-6 px`, `maxAttrErr=0`）。

## 里程碑状态总表（M0 → M1 → M2 → M3/M4 → M5/M6）

**全部里程碑 M0–M6 已完成（`All Done`）**

| Milestone | Phase | Status | Core Scope | Target Packages |
| :--- | :--- | :--- | :--- | :--- |
| **M0** | 工程卫生与开箱交付 | `Done` | 已联网 `pnpm install` 还原 `@openrig/importers` workspace Junction；已落地 `openrig export --single-file` 单文件内联与 GitHub Actions CI/Pages 工作流；`vite.config.ts` 已支持相对路径/`VITE_BASE_PATH` | `@openrig/editor`, `@openrig/renderer-webgl`, `@openrig/cli`, `@openrig/mcp` |
| **M1** | 实时驱动与交互层 | `Done` | 已抽象 `ParameterDriver` 与 `DriverBlender`（`@openrig/core` 与 `@openrig/modifiers` 保持零 DOM / 零 ML）；已在浏览器宿主层按需懒加载 MediaPipe 面捕与 Web Audio 麦克风口型驱动并接入独立播放器与编辑器 | `@openrig/renderer-webgl`, `@openrig/editor`, `@openrig/core` |
| **M2** | 美术管线与 PSD 兼容性 | `Done` | 已抽离无 Node 依赖的 `@openrig/importers/psd-common`，Node 与浏览器端统一实现组作用域剪贴解析并补全 11 项标准默认参数；已增强中英日 `inferSemanticRole`、剪贴附属层自动挂载、下颌分流与幂等 `suggestAutoRigOps` | `@openrig/importers`, `@openrig/editor` |
| **M3** | 核心变形与曲线精度 | `Done` | `SCHEMA_VERSION` 升级至 `"0.3.0"`（兼容 `v0.1`/`v0.2` 无损 `migrateProject`）；已扩展 `vertex_deltas`/`drawOrder` 关键形与非线性 `KeyformCurve` 校验；已落地 `evaluateCurve`、局部 `vertex_deltas`、动态 `drawOrder` 排序与 3D+ 布尔格容斥角点合成 | `@openrig/spec`, `@openrig/core` |
| **M4** | 渲染管线与性能优化 | `Done` | `SCHEMA_VERSION` 升级至 `"0.4.0"`（兼容 `v0.1`–`v0.3` 无损迁移），新增节点/关键形 `multiplyColor` / `screenColor` 与可逆 `set_tint`；`FRAG_MESH_SRC` 实现预乘安全染色；新增 MaxRects BSSF 纹理图集打包（含 1px 边缘外扩）、保序合批与 FBO 遮罩复用并通过真 WebGL2 像素对齐校验 | `@openrig/spec`, `@openrig/core`, `@openrig/renderer-webgl`, `@openrig/editor` |
| **M5** | 编辑器与 Agent 生态 | `Done` | 新增 `canvasToMeshLocal`（含内置修改器逆变换）；Studio 落地网格顶点点选/框选拖拽记录 `vertex_deltas`（自动补种零姿态与事务撤销合并）、SVG 可拖拽 cubic-bezier 曲线编辑器、`multiplyColor`/`screenColor` 染色控件与图层树徽标、3D+ 角点合成与单文件导出按钮；`@openrig/mcp` 扩展至 14 个工具（新增 `scene_inspect_atlas`、`rig_patch_keyform`、`node_set_tint`、`render_pose_frame`）并同步更新 `skills/openrig-artist/SKILL.md` | `@openrig/core`, `@openrig/editor`, `@openrig/mcp`, `skills/openrig-artist` |
| **M6** | 生态扩展与多端运行时 | `Done` | 严格限定 3 项：1) 可选单图 AI 分割插件接口（`@openrig/importers/segmentation`，含注册表、`mask`/`rgba`/`bounds` 裁切与 `auto-rig` 衔接）；2) 零运行时依赖、可 tree-shake 的 `@openrig/player` SDK（`packages/player/`）；3) 纯 `std` **Rust**、纯 C# **Unity**（含 `MonoBehaviour`/HLSL）、**Godot 4**（含 `Node2D`/`gdshader`）原生运行时及 `runtimes/parity` 金标准 `golden_contact_sheet.png` 跨端误差测试（Rust `9.09e-6 px`、Unity `9.99e-6 px`） | `@openrig/importers`, `@openrig/player`, `runtimes/*` |

## 标准本地校验命令

```bash
# 全仓类型检查
pnpm typecheck   # 沙箱回退: node ./scripts/workspace-run.mjs typecheck

# 全仓构建（9 个 Workspace 包）
pnpm build       # 沙箱回退: node ./scripts/workspace-run.mjs build

# 全量 Vitest 测试（基线: 13 files / 83 tests）
pnpm test        # 沙箱回退: node ./node_modules/vitest/vitest.mjs run

# 原生 Rust Parity 校验（零外部 crate）
cargo test --offline --manifest-path ./runtimes/rust/Cargo.toml
```

> 索引文档：[README.md](./README.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [docs/roadmap.md](./docs/roadmap.md)
