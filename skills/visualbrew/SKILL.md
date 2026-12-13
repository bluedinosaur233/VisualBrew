---
name: visualbrew
description: Manage, enrich, re-organize, and recall visual references and AI-ready style + motion recipes (DESIGN.md / Motion Grammar / storyboards) from the user's local VisualBrew library via the `vbrew` CLI without requiring any external API keys. Use whenever the user asks to organize or re-organize VisualBrew cards, search/recall saved visual references, capture a reference URL/image/video/prompt, or build UI/motion/visuals in the style of a saved VisualBrew card.
---

# VisualBrew Agent Skill

VisualBrew is a local-first visual reference and style/motion recipe library. The user's desktop app and `vbrew` (alias of `visualbrew`) CLI share the exact same plain-text `card.md` + media library. Always pass `--json` when invoking `vbrew` so outputs are structured and unambiguous.

## Core Commands

| Task | Command |
|---|---|
| List items awaiting organization | `vbrew inbox --json` |
| Read full card, paths & `recipe_hash` | `vbrew get <id> --json` |
| Fuzzy recall by plain memory, color, tag, type | `vbrew search --q "<keywords>" [--color <family>] [--type video\|web\|image\|prompt] [--visual-source diffusion\|code_art\|design_ui\|photo_real] [--tag <tag>] --json` |
| Extract high-density motion transition frames | `vbrew frames <id> --range "00:05-00:08" [--fps 4] [--max-frames 16] --json` |
| Inspect one source-size PNG | `vbrew frames <id> --at "00:05.125" --json` |
| Export a source-size MP4 with audio when available | `vbrew clip <id> --range "00:05-00:08" --json` |
| Write back AI analysis (patch-only, conflict-safe) | `vbrew enrich <id> --title "..." [--visual-source diffusion\|code_art\|design_ui\|photo_real] --tags "a,b" --mood "x,y" --plain-memory "..." --recipe-file <path> --expected-recipe-hash <hash> --json` |
| Quick capture URL, local file, or prompt text | `vbrew add "<url\|file\|text>" [--clip-range "00:12-00:25"] [--visual-source ...] [--note "..."] --json` |
| Resume pending or failed local media tasks | `vbrew process [id] --json` |
| Rebuild SQLite index from `card.md` files | `vbrew reindex --json` |
| Check `ffmpeg` / `yt-dlp` / library health | `vbrew doctor --json` |

---

## Workflow A: Organizing / Re-organizing Cards ("整理 VisualBrew 收件箱" / "重整理卡片")

1. **Fetch target card(s)**:
   - For batch inbox: run `vbrew inbox --json`.
   - For re-organizing a specific existing card: run `vbrew get <id> --json`.
2. **Inspect media readiness before analyzing**:
   - Check `media_state`:
     - If a `web` card has `web_capture: "pending_desktop"`, do **not** fabricate visual details; inform the user to open VisualBrew Desktop so it auto-captures the screenshot and CSS tokens.
     - If local media steps (`original`, `cover`, `storyboard`) are `pending`, run `vbrew process <id> --json` first.
3. **Inspect visual artifacts deeply (CRITICAL FOR VIDEO!)**:
   - Call `vbrew get <id> --json` to read `user_note`, `source_prompt`, `recipe_hash`, and absolute file `paths`.
   - **Video cards — Fast & High-Signal Inspection (TARGET: 45–90 seconds per card, DO NOT spend 15+ minutes slicing a long video into 8 chunks!)**:
     - **Short videos (≤ 45s)**: if you support native video input, read `paths.original` in a **single pass** (do not slice into many chunks or create many scratch files). If image-only, read `paths.storyboard` plus at most 1–2 `vbrew frames` strips on the best transition.
     - **Long videos (> 45s, e.g. 2–5 min MVs)**: **NEVER slice the entire 1080p video into 6–8 chunks!** Read `paths.storyboard` to see the overall arc, plus watch `paths.preview` (lightweight 12s preview) or inspect at most 1–2 representative 10–15s highlight segments.
     - **Can read video (and audio)**: read `paths.original` or use `vbrew clip` to review a short action between storyboard tiles. Read the returned `outputPath`, check the actual `range` and `hasAudio`.
     - All export times are relative to the local original. For a card imported at `01:00-01:20`, use `--range 00:03-00:06` for source `01:03-01:06`. Never add the import offset to the command. Use `frames --at` to check fine detail.
   - **Web cards**: read `paths.cover` / `paths.original` AND `paths.webTokens` (`derived/web_tokens.json` for exact hex palette and font families).
   - **Image / Prompt cards**: read `paths.original` (or `paths.cover`) and `card.source_prompt`; also classify `--visual-source` (`diffusion` for AI diffusion models, `code_art` for SVG/Canvas/D3/Manim/Shader diagrams, `design_ui` for UI/posters, `photo_real` for photography/film stills).
4. **Synthesize dual-layer memory + concise, transferable recipe**:
   - `title`: crisp, memorable title in the user's language.
   - `plain_memory`: colloquial recall description matching how a human vaguely remembers it later.
   - `tags` & `mood`: bilingual/domain-relevant searchable tags and mood words.
   - `vibe_recipe` (write to a temporary UTF-8 markdown file and pass `--recipe-file`; **target length: 900–1,800 chars, crisp & high-signal — avoid bloated 6,000+ char essays!**):
     - **For `video` cards — Transferable Motion Grammar (NOT rigid source-plot templates!)**:
       Always separate **transferable style/motion principles** from **source-domain examples**:
       1. **Visual Identity & Color/Lighting Tokens**: exact Hex palette, lighting direction, surfaces, typography.
       2. **Reusable Motion Patterns & Transition Grammar**: abstract the *mechanics* (e.g. "hero line morphs into live UI", "multi-step cards collapse into single action", "Z-axis pull-back into spatial Bento galaxy") as an **optional toolkit** — explicitly note that downstream projects must adapt or omit patterns that don't fit their own product story.
       3. **Zero Dead-Hold & Continuous Ambient Layer**: glow drift, dot-matrix wave, subtle dolly `scale 1.0 → 1.04`, parallax ratio — forbid static holds > 0.6s.
       4. **Micro-Interaction Archetypes & Kinetic Typography**: masked/staggered text reveals, live counters/scrolling lists/cursor clicks.
       5. **Executable Physics, Pacing & SFX Cues**: Remotion/CSS/GSAP `spring({ damping, stiffness, mass })` or `cubic-bezier(...)`, beat budget (1.2s–2.8s per beat), whoosh/click SFX cues, and anti-patterns.
     - **For `web` cards**: produce a `DESIGN.md`-compatible breakdown (color tokens & roles, typography hierarchy, layout/grid & spacing rhythm, surface/border/glow treatments, interactive states, and anti-patterns).
     - **For `image` / `prompt` cards**: produce composition, lighting, material/color recipe, visual source classification, and reusable prompt building blocks.
   - `timestamps` (for videos): keep to **5–10 highest-value moments** (not 50 exhaustive timestamps), e.g. ``- `00:05` 蓝线端点 Match Cut 变形成白色产品后台折线图``.
5. **Write back safely with patch semantics & optimistic lock**:
   - Always pass `--expected-recipe-hash <recipe_hash>` obtained from `vbrew get`.
   - `vbrew enrich` preserves `user_note`, `source_prompt`, and any custom sections untouched, and sets `status` to `ready`.
   - **Handling `CONFLICT`**: If `vbrew enrich` returns `"code": "CONFLICT"`, re-read `vbrew get <id> --json`, merge thoughtfully with the user's latest `vibe_recipe`, and retry with the new `recipe_hash`.

---

## Workflow B: Fuzzy Recall & High-Fidelity Reproduction

When the user asks you to build a website, graphic, or promo video inspired by a saved VisualBrew card:

1. Run `vbrew search --q "<keywords>" [--color <family>] [--visual-source ...] --json` (or `vbrew get <id> --json` if an ID was given).
2. Read the complete `card.vibe_recipe`, `card.source_prompt`, `card.frontmatter.dominant_colors`, `card.frontmatter.user_note`, and inspect `paths.storyboard` / `paths.original` / `paths.webTokens`.
3. **For video / motion reproduction (Remotion, Motion Canvas, Three.js, CSS/GSAP)**:
   - **Product Narrative First — Adapt, Don't Clone**:
     - Design the storyboard and scenes 100% around the **target product's own natural story and UI**.
     - Treat the reference card's palette, lighting, typography, easing physics, and motion grammar as your **style & motion system**, NOT a rigid shot-by-shot template. **Never force source-domain-specific widgets or plot beats that don't belong to the target subject** just because the reference video had them!
   - If you support native video input, you may also view `paths.original` (or `paths.preview`) alongside `vibe_recipe` to feel the pacing; if image-only, run `vbrew frames <id> --range "<start>-<end>" --fps 4 --json` on 1–2 relevant transition moments before coding.
   - **Anti-PPT Motion Checklist**:
     - **Zero Dead Holds**: every frame carries active motion (camera push/pull, ambient glow drift, parallax, or element evolution — never leave a static title/card frozen for 1.5–2s).
     - **Natural Match Cuts / Morphs**: choose 2–3 cross-scene continuities that genuinely fit the target product's own UI/workflow (not plain opacity fades or forced gimmicks).
     - **Authentic Micro-Interactions**: animate real interactions belonging to the target product (typing, diffing, running tests, clicking, expanding) rather than static screenshots.
     - **Beat-Synced Pacing & Audio**: align transitions and micro-SFX (whoosh / click / swell) to music beats.
   - **Post-Render Self-Review**: inspect key rendered frames (or watch the output), verify narrative clarity and motion fluidity, and do one targeted polish pass before finalizing.
