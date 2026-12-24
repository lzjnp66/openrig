---
name: openrig-artist
description: End-to-end SOP for AI Agents to rig layered PSD or PNG characters in OpenRig v0.4 (M5) using MCP/CLI tools, vertex/curve/tint refinement, atlas auditing, and multi-pose WebGL2 visual verification.
---

# OpenRig Artist Skill (Agent SOP · v0.4 / M5)

Use this workflow whenever a user gives you a layered PSD, PNG folder, or raw OpenRig project and asks you to make the character move naturally.

## Step 1 — Import, Migrate & Audit Assets / Atlas

1. Call `project_import` (or `openrig import <input> -o <dir> [--auto-rig]`).
   - PSD imports preserve ancestor group `hidden` and `opacity` states and isolate clipping masks per layer group; PNG folder imports automatically trim transparent padding (`trimBox`).
   - If upgrading an older v0.1 / v0.2 / v0.3 project on disk, run `openrig migrate <dir> [--out <path>]` to normalize `schemaVersion` to `"0.4.0"` losslessly.
2. Read the generated `assets/labeled_overview.png` with your vision capability so you can identify every layer (`#01`, `#02`, ...) even if PSD names are messy.
3. Call `scene_inspect` (or `openrig inspect <dir> [--json]`) to inspect:
   - Full `nodes` details (for meshes: `position`, `rotation`, `scale`, `opacity`, `visible`, `blendMode`, `multiplyColor`, `screenColor`, `vertexCount`, `meshSpec`; for `warp_deformer`: `bounds`/`cols`/`rows`/`interpolation`/`controlPoints`).
   - Top-level `assets`, `keyforms`, `physics`, `glue`, `modifiers`, `parameters`, `presets`/`presetNames`, `summary` (`meshCount`, `deformerCount`, `keyformCount`, `keyformProperties`, `curvedKeyformCount`, `tintedNodeIds`), and `validation` diagnostics.
4. Call `scene_inspect_atlas` to audit MaxRects texture packing (`pageCount`, per-page `fillRatio`, `oversized` fallback assets) and estimated WebGL2 render cost (`standaloneDrawCalls` vs `atlasDrawCalls`, `maskPassCount`, and `batchBreaks` reasons such as `blendMode`, `mask`, `opacity`, `multiplyColor`, `screenColor`, or atlas page switch).

## Step 2 — Auto-Rig Baseline, Hierarchy & Static Tinting

1. Run `rig_auto_setup` (or pass `--auto-rig` to `openrig import` / `openrig demo`) to heuristically infer trilingual (EN/ZH/JP) `semanticRole`s, parent facial features & front hair under `head` (including clipped accessory layers and jaw split), clip pupils (`pupil_l/r`) to eye whites (`eye_white_l/r`), set `zDepth` & `pivot` defaults, and attach matching Smart Modifiers idempotently.
2. Refine any misclassified or custom layers via `scene_apply_ops`:
   - Adjust `set_role`, `set_parent`, `set_clip`, `set_pivot`, `set_z_depth`, `set_draw_order`, or `set_blend_mode`.
   - Create `warp_deformer` / `rotation_deformer` nodes via `upsert_node` and `set_warp_points`.
   - Add seam bindings between adjacent meshes (e.g., head/neck or sleeves/torso) via `upsert_glue` (`GlueConstraint`).
3. Apply static premultiplied-safe per-layer tinting via `node_set_tint` (`multiplyColor` for dark shadow tinting, `screenColor` for glow/blush brightening; pass `null` to reset). Tints do **not** inherit down `parentId`.

## Step 3 — Smart Modifiers, Sparse Keyforms, Curves & 3D+ Corner Synthesis

Configure the relevant modifiers via `upsert_modifier`:
1. `breath`: link `bodyIds` & `headIds`.
2. `blink`: link `leftEyeIds`/`rightEyeIds` (sclera + pupil) and `leftEyelidIds`/`rightEyelidIds` (`mode`: `"squash"` or `"clip"`).
3. `hair_sway`: link hair layers (`anchorEdge: "top"`, adjust `amplitudePx`, `stiffness`, `damping`, `windStrength`).
4. `head_parallax`: link `headNodeId` (supports both `mesh` and `rotation_deformer` head nodes), `affectedIds`, and `pupilIds`.
5. `lip_sync`: link `mouthIds` (and optional `jawIds`) driven by `ParamMouthOpenY` (`0..1`) and `ParamMouthForm` (`-1..1`).

Use `rig_patch_keyform` for targeted refinement without rewriting full arrays:
- **Sparse `vertex_deltas` / `warp_deltas`**: pass `sparseDeltas: [{ index, delta: [dx, dy] }, ...]`. With `autoSeedRest: true` (default), a zero rest keyform is seeded automatically at parameter defaults so the mesh stays undistorted at rest.
- **Dynamic `drawOrder`**: animate layering flips (e.g., arm passing behind torso) using scalar `drawOrder` deltas.
- **Dynamic tinting**: animate blush or shadow strength via `multiplyColor` / `screenColor` (`[r, g, b, a]` in `[0, 1]`).
- **Nonlinear easing `curve`**: pass `"linear"`, `"ease_in"`, `"ease_out"`, `"ease_in_out"`, `"step"`, or cubic-bezier `[x1, y1, x2, y2]` (`null` clears back to linear).

When authoring 2D or 3D+ parameter grids (e.g., `ParamAngleX × ParamAngleY` or `× ParamAngleZ`), author center and lower-dimensional axis extremes first, then call `rig_synthesize_corners`:
- 2D: `{ projectDir, targetId, property, paramX, paramY }`
- 3D+: `{ projectDir, targetId, property, axes: ["ParamAngleX", "ParamAngleY", "ParamAngleZ"] }`

Run `project_validate` (or `openrig validate <dir>`) and ensure `errors.length === 0`.

## Step 4 — Visual Self-Verification (Mandatory Loop)

1. Call `render_contact_sheet` with `poses` (e.g. `["default", "blink", "look_left", "look_right", "breath_peak", "wind_sway", "smile"]`), optional `poseOverrides` for ad-hoc test poses without mutating saved presets, and optional `useAtlas` (`true` by default).
2. Call `render_pose_frame` for close-up single-frame inspection at full canvas resolution (returns real headless WebGL2 `stats`: `drawCalls`, `mainDrawCalls`, `maskPasses`, `textureBinds`, `batchedMeshes`, `atlasPages`).
3. Inspect `contact_sheet.png` and close-up PNGs closely using the symptom → fix checklist:
   - **Sclera bleed on blink**: increase eyelid downward shift or switch `blink.mode` to `"clip"`.
   - **Detached hair roots**: verify `anchorEdge` matches the root edge or adjust `pivot`.
   - **Inverted depth parallax**: check `zDepth` signs (front hair positive, back hair negative).
   - **Mouth / jaw mismatch**: tune `lip_sync` (`openScaleY`, `openOffsetY`, `smileScaleX`, `jawDropPx`) and inspect a `smile` / open-mouth pose.
   - **Seam gaps between adjoining layers**: add or tighten a `GlueConstraint` (`upsert_glue`).
   - **Stiff / robotic linear transitions**: attach `curve` (`"ease_in_out"`, `"ease_out"`, or custom cubic-bezier) via `rig_patch_keyform`.
   - **Incorrect overlap during turns/arms**: add dynamic `drawOrder` keyforms (use `"step"` curve for crisp snaps).
   - **Harsh flat lighting or missing blush**: refine `multiplyColor` / `screenColor` via `node_set_tint` or `rig_patch_keyform`.
   - **Local mesh pinches / corner gaps**: refine offending vertices directly via `rig_patch_keyform` (`property: "vertex_deltas"`, `sparseDeltas`).
   - **Excessive WebGL2 draw calls**: inspect `scene_inspect_atlas` `batchBreaks` and merge unnecessary state changes (blendMode/mask/tint/opacity splits) or keep assets sized within `maxSize`.
4. If fine-grained control is needed on a modifier-driven pose, ensure the modifier is `enabled: true`, call `modifier_bake` (or `openrig bake <dir> --modifier <id>`), and patch individual `warp_deltas` / `vertex_deltas` keyforms via `rig_patch_keyform`.
5. Re-render and re-verify until every pose looks clean.

## Step 5 — Export & Hand Off

Call `project_export_player` (or `openrig export <dir> -o <dist-dir>` or `-o <player.html> --single-file`) to produce either a standalone HTML/WebGL2 folder or a self-contained single-file HTML player with interactive preset pills, idle/tracking toggles, pose reset, `?transparent=1` (OBS), and `?atlas=0/1` debugging flags.
