# OpenRig 开发路线图看板（Planning Kanban）

> **当前基线**：`v0.2.0`（commit `cac1599`）· **Next Up: M0**
> 详细技术规格、代码审计积压与版本演进红线见 [docs/roadmap.md](./docs/roadmap.md)。

## v0.2.0 已验证基线

- **Workspace 构建**：8 个包全部构建通过（`@openrig/spec`、`@openrig/core`、`@openrig/modifiers`、`@openrig/importers`、`@openrig/renderer-webgl`、`@openrig/cli`、`@openrig/mcp`、`@openrig/editor`）及 Agent SOP `skills/openrig-artist/SKILL.md`。
- **测试基线**：Vitest **9 files / 47 tests** 全量通过（`spec` 7 / `core` 8 / `importers` 6 / `modifiers` 5 / `renderer-webgl` 5 / `editor` 8 / `cli` 3+3 / `mcp` 2）。

## 里程碑状态总表（M0 → M1 → M2 → M3/M4 → M5/M6）

**Next Up: M0**

| Milestone | Phase | Status | Core Scope | Target Packages |
| :--- | :--- | :--- | :--- | :--- |
| **M0** | 工程卫生与开箱交付 | **Next Up** (`Pending`) | 联网 `pnpm install` 替换 `@openrig/importers` 离线 shim 为工作区 Junction；`openrig export --single-file` 单文件内联消除 `file://` CORS；`vite.config.ts` 支持相对路径/`VITE_BASE_PATH` 适配 GitHub Pages `/openrig/` 与 `openrig studio` `/` | `@openrig/editor`, `@openrig/renderer-webgl`, `@openrig/cli` |
| **M1** | 实时驱动与交互层 | `Planned` | 抽象 `ParameterDriver` 契约，保持 `@openrig/core` 零 DOM / 零 ML；在浏览器宿主层按需懒加载 MediaPipe 面捕、眼动与麦克风口型驱动 | `@openrig/renderer-webgl`, `@openrig/editor`, `@openrig/core` |
| **M2** | 美术管线与 PSD 兼容性 | `Planned` | 修复 `collectLeafLayers` 跨组剪贴泄漏（含浏览器端同步）；补全 `ParamAngleZ`、`ParamMouthOpenY`、`ParamMouthForm`、`ParamEyeBallX`/`ParamEyeBallY` 默认参数；增强双语自动绑定 | `@openrig/importers`, `@openrig/editor` |
| **M3** | 核心变形与曲线精度 | `Planned` | 扩展 `KeyformPropertySchema` 支持 `vertex_deltas` 与 `drawOrder` 关键形及 `migrateProject` 无损升级；扩展 3D+ 多角合成与非线性插值曲线 | `@openrig/spec`, `@openrig/core` |
| **M4** | 渲染管线与性能优化 | `Planned` | `FRAG_MESH_SRC` 增加预乘安全的 `u_multiplyColor` / `u_screenColor` 染色；实现纹理图集打包（Texture Atlas）与合批渲染 | `@openrig/renderer-webgl` |
| **M5** | 编辑器与 Agent 生态 | `Planned` | Studio 曲线与网格顶点精修交互体验升级；打通 `@openrig/mcp` 与 `skills/openrig-artist/SKILL.md` 端到端精修闭环 | `@openrig/editor`, `@openrig/mcp`, `skills/openrig-artist` |
| **M6** | 生态扩展与多端运行时 | `Planned` | 严格限定 3 项：单图 AI 分割插件、`@openrig/player` 轻量嵌入式 npm SDK、Unity/Godot/Rust 原生运行时对齐 `@openrig/spec` 与金标准图测试 | `@openrig/importers`, `@openrig/player`, `runtimes/*` |

## 标准本地校验命令

```bash
# 全仓类型检查
pnpm typecheck   # 沙箱回退: node ./scripts/workspace-run.mjs typecheck

# 全仓构建（8 个 Workspace 包）
pnpm build       # 沙箱回退: node ./scripts/workspace-run.mjs build

# 全量 Vitest 测试（基线: 9 files / 47 tests）
pnpm test        # 沙箱回退: node ./node_modules/vitest/vitest.mjs run
```

> 索引文档：[README.md](./README.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [docs/roadmap.md](./docs/roadmap.md)
