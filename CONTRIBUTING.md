# Contributing to OpenRig

欢迎参与 OpenRig 开发！仓库按职责拆分为独立 pnpm 子包，多数贡献只需改动单个包：

- **新增语义修改器（最适合新手 PR）**：在 `packages/modifiers/src/` 新增一个实现 `ModifierPlugin`（包含 `compile` 与 `bake`）的模块，在 `registry.ts` 注册，并在 `packages/modifiers/test/` 中补充 `compile` vs `bake` 顶点一致性测试（误差 `< 1e-3`）。
- **新增导入器**：在 `packages/importers/src/` 输出标准 `OpenRigProject` + PNG 切片，并调用 `generateLabeledOverview` 生成识图总览。
- **修改协议**：所有 IR 变更先改 `packages/spec/src/schema.ts`、`operations.ts`、`validate.ts`，保持向后兼容与可逆 `inverseOps`。

## 本地验证流程

```bash
pnpm -r typecheck
pnpm -r build
pnpm -r test
```

提交 PR 前请确保所有测试通过且无未提交的 `tmp-*` 临时产物。
