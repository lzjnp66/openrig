---
name: openrig-artist
description: End-to-end SOP for AI Agents to rig layered PSD or PNG characters in OpenRig v0.2 using MCP/CLI tools and multi-pose visual contact sheet verification.
---

# OpenRig Artist Skill (Agent SOP · v0.2)

Use this workflow whenever a user gives you a layered PSD, PNG folder, or raw OpenRig project and asks you to make the character move naturally.

## Step 1 — Import, Migrate & Inspect Assets

1. Call `project_import` (or `openrig import <input> -o <dir> [--auto-rig]`).
   - PSD imports preserve ancestor group `hidden` and `opacity` states; PNG folder imports automatically trim transparent padding (`trimBox`) unless disabled in code.
   - If upgrading an older v0.1 project on disk, run `openrig migrate <dir> [--out <path>]` to normalize `schemaVersion` to `"0.2.0"` with `glue: []`.
2. Read the generated `assets/labeled_overview.png` with your vision capability so you can identify every layer (`#01`, `#02`, ...) even if PSD names are messy.
3. Call `scene_inspect` (or `openrig inspect <dir> [--json]`) to inspect:
   - Full `nodes` details (`position`, `rotation`, `scale`, `opacity`, `visible`, `blendMode`, `meshSpec`, plus `bounds`/`cols`/`rows`/`interpolation`/`controlPoints` for `warp_deformer`).
   - `keyforms`, `physics`, `glue`, `modifiers`, `parameters`, `presets`/`presetNames`, and `validation` diagnostics.

## Step 2 — Auto-Rig Baseline & Hierarchy Refinement

1. Run `rig_auto_setup` (or pass `--auto-rig` to `openrig import` / `openrig demo`) to heuristically infer bilingual (EN/ZH) `semanticRole`s, parent facial features & front hair under `head`, clip pupils (`pupil_l/r`) to eye whites (`eye_white_l/r`), set `zDepth` & `pivot` defaults, and attach matching Smart Modifiers only for roles present in the project.
2. Inspect the result and refine any misclassified or custom layers via `scene_apply_ops` in a clean batch:
   - Adjust `set_role`, `set_parent`, `set_clip`, `set_pivot`, `set_z_depth`, `set_draw_order`, or `set_blend_mode`.
   - Create `warp_deformer` / `rotation_deformer` nodes via `upsert_node` and `set_warp_points` when you need dedicated deformer cages.
   - Add seam bindings between adjacent meshes (e.g., head/neck or sleeves/torso) via `upsert_glue` (`GlueConstraint`).

## Step 3 — Configure Smart Modifiers, 2D Keyforms & Validate

Ensure the relevant modifiers are configured via `upsert_modifier`:
1. `breath`: link `bodyIds` & `headIds`.
2. `blink`: link `leftEyeIds`/`rightEyeIds` (sclera + pupil) and `leftEyelidIds`/`rightEyelidIds` (`mode`: `"squash"` or `"clip"`).
3. `hair_sway`: link hair layers (`anchorEdge: "top"`, adjust `amplitudePx`, `stiffness`, `damping`, `windStrength`).
4. `head_parallax`: link `headNodeId` (supports both `mesh` and `rotation_deformer` head nodes), `affectedIds`, and `pupilIds`.
5. `lip_sync`: link `mouthIds` (and optional `jawIds`) driven by `ParamMouthOpenY` (`0..1`) and `ParamMouthForm` (`-1..1`), tuning `openScaleY`, `openOffsetY`, `smileScaleX`, `smileOffsetY`, and `jawDropPx`.

When authoring 2D parameter grids (e.g., `ParamAngleX × ParamAngleY`), author the center `(0, 0)` and 1D axis extremes first, then call `rig_synthesize_corners` (`{ projectDir, targetId, property, paramX, paramY }`) to synthesize missing 2D corner keyforms and fold the 1D axis bindings cleanly into the 2D table without double-counting.

Run `project_validate` (or `openrig validate <dir>`) and ensure `errors.length === 0`.

## Step 4 — Visual Self-Verification (Mandatory Loop)

1. Call `render_contact_sheet` with `poses` (e.g. `["default", "blink", "look_left", "look_right", "breath_peak", "wind_sway", "smile"]`).
   - **Ad-hoc `poseOverrides` in snapshots**: To test arbitrary parameter combinations without editing existing presets permanently, either save a named preset via `scene_apply_ops` (`save_preset`) and pass it in `poses`, or call `@openrig/renderer-webgl` directly (`renderContactSheet(dir, { outputPath, poses, poseOverrides })` / `renderPoseFrame(dir, { outputPath, pose, overrides })`).
2. Inspect `contact_sheet.png` closely for artifacts:
   - **Sclera bleed on blink**: increase eyelid downward shift or switch `blink.mode` to `"clip"`.
   - **Detached hair roots**: verify `anchorEdge` matches the root edge or adjust `pivot`.
   - **Inverted depth parallax**: check `zDepth` signs (front hair positive, back hair negative).
   - **Mouth / jaw mismatch**: tune `lip_sync` (`openScaleY`, `openOffsetY`, `smileScaleX`, `jawDropPx`) and test a `smile` / open-mouth pose.
   - **Seam gaps between adjoining layers**: add or tighten a `GlueConstraint` (`upsert_glue`).
3. If fine-grained control is needed on a specific pose, ensure the modifier is `enabled: true`, call `modifier_bake` (or `openrig bake <dir> --modifier <id>`), and patch individual `warp_deltas` keyforms via `scene_apply_ops` (`set_keyform`).
4. Re-render and re-check until all poses look natural.

## Step 5 — Export & Hand Off

Call `project_export_player` (or `openrig export <dir> -o <dist-dir>`) to produce a standalone HTML/WebGL2 folder with interactive preset pills, idle/tracking toggle, and pose reset (append `?transparent=1` for OBS browser sources).
