# OpenRig 开发路线图看板（Planning Kanban）

> **当前基线**：`v0.2.0` + `M0` + `M1` + `M2` + `M3` + `M4`（`46fa2af` 基线上完成 M4，`SCHEMA_VERSION = "0.4.0"`）· **Next Up: M5**
> 详细技术规格、代码审计积压与版本演进红线见 [docs/roadmap.md](./docs/roadmap.md)。

## 当前已验证基线

- **Workspace 构建**：8 个包全部构建通过（`@openrig/spec`、`@openrig/core`、`@openrig/modifiers`、`@openrig/importers`、`@openrig/renderer-webgl`、`@openrig/cli`、`@openrig/mcp`、`@openrig/editor`）及 Agent SOP `skills/openrig-artist/SKILL.md`。
- **测试基线**：Vitest **11 files / 70 tests** 全量通过（`spec` 9 / `core` 13 / `importers` 8 / `modifiers` 5 / `renderer-webgl` 12+5 / `editor` 9+1 / `cli` 3+3 / `mcp` 2）。

## 里程碑状态总表（M0 → M1 → M2 → M3/M4 → M5/M6）

**Next Up: M5**

| Milestone | Phase | Status | Core Scope | Target Packages |
| :--- | :--- | :--- | :--- | :--- |
| **M0** | 工程卫生与开箱交付 | `Done` | 已联网 `pnpm install` 还原 `@openrig/importers` workspace Junction；已落地 `openrig export --single-file` 单文件内联与 GitHub Actions CI/Pages 工作流；`vite.config.ts` 已支持相对路径/`VITE_BASE_PATH` | `@openrig/editor`, `@openrig/renderer-webgl`, `@openrig/cli`, `@openrig/mcp` |
| **M1** | 实时驱动与交互层 | `Done` | 已抽象 `ParameterDriver` 与 `DriverBlender`（`@openrig/core` 与 `@openrig/modifiers` 保持零 DOM / 零 ML）；已在浏览器宿主层按需懒加载 MediaPipe 面捕与 Web Audio 麦克风口型驱动并接入独立播放器与编辑器 | `@openrig/renderer-webgl`, `@openrig/editor`, `@openrig/core` |
| **M2** | 美术管线与 PSD 兼容性 | `Done` | 已抽离无 Node 依赖的 `@openrig/importers/psd-common`，Node 与浏览器端统一实现组作用域剪贴解析并补全 11 项标准默认参数；已增强中英日 `inferSemanticRole`、剪贴附属层自动挂载、下颌分流与幂等 `suggestAutoRigOps` | `@openrig/importers`, `@openrig/editor` |
| **M3** | 核心变形与曲线精度 | `Done` | `SCHEMA_VERSION` 升级至 `"0.3.0"`（兼容 `v0.1`/`v0.2` 无损 `migrateProject`）；已扩展 `vertex_deltas`/`drawOrder` 关键形与非线性 `KeyformCurve` 校验；已落地 `evaluateCurve`、局部 `vertex_deltas`、动态 `drawOrder` 排序与 3D+ 布尔格容斥角点合成 | `@openrig/spec`, `@openrig/core` |
| **M4** | 渲染管线与性能优化 | `Done` | `SCHEMA_VERSION` 升级至 `"0.4.0"`（兼容 `v0.1`–`v0.3` 无损迁移），新增节点/关键形 `multiplyColor` / `screenColor` 与可逆 `set_tint`；`FRAG_MESH_SRC` 实现预乘安全染色；新增 MaxRects BSSF 纹理图集打包（含 1px 边缘外扩）、保序合批与 FBO 遮罩复用并通过真 WebGL2 像素对齐校验 | `@openrig/spec`, `@openrig/core`, `@openrig/renderer-webgl`, `@openrig/editor` |
| **M5** | 编辑器与 Agent 生态 | **Next Up** (`Pending`) | Studio 曲线与网格顶点精修交互体验升级；打通 `@openrig/mcp` 与 `skills/openrig-artist/SKILL.md` 端到端精修闭环 | `@openrig/editor`, `@openrig/mcp`, `skills/openrig-artist` |
| **M6** | 生态扩展与多端运行时 | `Planned` | 严格限定 3 项：单图 AI 分割插件、`@openrig/player` 轻量嵌入式 npm SDK、Unity/Godot/Rust 原生运行时对齐 `@openrig/spec` 与金标准图测试 | `@openrig/importers`, `@openrig/player`, `runtimes/*` |

## 标准本地校验命令

```bash
# 全仓类型检查
pnpm typecheck   # 沙箱回退: node ./scripts/workspace-run.mjs typecheck

# 全仓构建（8 个 Workspace 包）
pnpm build       # 沙箱回退: node ./scripts/workspace-run.mjs build

# 全量 Vitest 测试（基线: 11 files / 70 tests）
pnpm test        # 沙箱回退: node ./node_modules/vitest/vitest.mjs run
```

> 索引文档：[README.md](./README.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [docs/roadmap.md](./docs/roadmap.md)
