---
name: openrig-artist
description: End-to-end SOP for AI Agents to rig layered PSD or PNG characters in OpenRig using MCP/CLI tools and multi-pose visual contact sheet verification.
---

# OpenRig Artist Skill (Agent SOP)

Use this workflow whenever a user gives you a layered PSD, PNG folder, or raw OpenRig project and asks you to make the character move naturally.

## Step 1 — Import & Inspect Assets

1. Call `project_import` (or `openrig import <input> -o <dir>`).
2. Read the generated `assets/labeled_overview.png` with your vision capability so you can identify every layer (`#01`, `#02`, ...) even if PSD names are messy.
3. Call `scene_inspect` to fetch node IDs, draw order, and existing validation warnings.

## Step 2 — Build Hierarchy, Roles, Pivots & Clipping Masks

Use `scene_apply_ops` in a single clean batch:
- Assign `semanticRole` (`body`, `head`, `eye_white_l/r`, `pupil_l/r`, `eyelid_l/r`, `mouth`, `hair_front_l/r`, `hair_back`).
- Set `parentId: "head"` on eyes, pupils, eyelids, mouth, and front hair.
- Clip pupils to eye whites: `{ op: "set_clip", nodeId: "pupil_l", clipTo: { targetIds: ["eye_white_l"] } }`.
- Set meaningful `pivot` points (hair roots at top `[0.5, 0.08]`, neck/head near bottom `[0.5, 0.88]`).
- Assign `zDepth` (`hair_back: -0.45`, `body: -0.1`, `head: 0.05`, `eye/mouth: 0.25..0.4`, `hair_front: 0.6`).

## Step 3 — Attach Smart Modifiers

Attach the 4 core modifiers via `upsert_modifier`:
1. `breath`: link `bodyIds` & `headIds`.
2. `blink`: link `leftEyeIds/rightEyeIds` (sclera + pupil) and `leftEyelidIds/rightEyelidIds`.
3. `hair_sway`: link hair layers (`anchorEdge: "top"`, adjust `amplitudePx` & `stiffness`).
4. `head_parallax`: link `headNodeId`, `affectedIds`, and `pupilIds`.

Run `project_validate` and ensure `errors.length === 0`.

## Step 4 — Visual Self-Verification (Mandatory Loop)

1. Call `render_contact_sheet` with `poses: ["default", "blink", "look_left", "look_right", "breath_peak", "wind_sway"]`.
2. Inspect `contact_sheet.png` closely for artifacts:
   - **Sclera bleed on blink**: increase eyelid downward shift or switch `blink.mode` to `"clip"`.
   - **Detached hair roots**: verify `anchorEdge` matches the root edge or adjust `pivot`.
   - **Inverted depth parallax**: check `zDepth` signs (front hair positive, back hair negative).
3. If fine-grained control is needed on a specific pose, call `modifier_bake` and patch individual `warp_deltas` keyforms via `scene_apply_ops`.
4. Re-render and re-check until all 6 poses look natural.

## Step 5 — Export & Hand Off

Call `project_export_player` to produce a standalone HTML/WebGL2 folder (append `?transparent=1` for OBS browser sources).
