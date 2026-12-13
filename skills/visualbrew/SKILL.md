---
name: visualbrew
description: Lightly organize, recall, and reuse visual references from the user's local VisualBrew library via the `vbrew` CLI without any external API keys. Use whenever the user asks to organize or re-organize VisualBrew cards, search/recall saved visual references, capture a reference URL/image/video/prompt, reuse a saved reference in new work, or request an on-demand professional breakdown of a saved card.
---

# VisualBrew Agent Skill

VisualBrew is a local-first visual reference library. The user's desktop app and `vbrew` (alias of `visualbrew`) CLI share the exact same plain-text `card.md` + media library. Always pass `--json` when invoking `vbrew` so outputs are structured and unambiguous.

## Three Separate Jobs

| Job | When | What it involves |
|---|---|---|
| **A. Light organize** (default) | "整理收件箱" / "重整理这张卡" | Title, plain memory, a few tags, verifiable positions, a few candidate concepts. **No recipe.** |
| **B. Professional breakdown** | Only when the user asks to learn, after choosing the whole card or a range | A teaching breakdown delivered in the conversation |
| **C. Reference / reuse** | "照这张参考做…" | Nothing is written to the card: hand over the selected original or clip, the user's own choices, and measured data |

Never mix them. Capturing, organizing, searching, and referencing never require a recipe or a breakdown. A card that is not analyzed yet, whose media is pending or failed, or whose breakdown failed or needs a retry is still fully usable — say what is missing and continue.

## Core Commands

| Task | Command |
|---|---|
| List items awaiting organization | `vbrew inbox --json` |
| Read full card, paths, `recipe_hash`, per-step media time | `vbrew get <id> --json` |
| Fuzzy recall by plain memory, color, tag, type | `vbrew search --q "<keywords>" [--color <family>] [--type video\|web\|image\|prompt] [--visual-source diffusion\|code_art\|design_ui\|photo_real] [--tag <tag>] --json` |
| Extract dense frames for a chosen range | `vbrew frames <id> --range "00:05-00:08" [--fps 4] [--max-frames 16] --json` |
| Light organize (patch-only, conflict-safe) | `vbrew enrich <id> --title "..." --plain-memory "..." --tags "a,b" --concepts "x,y" --timestamps-file <path> --append-timestamps --elapsed-ms <ms> --expected-recipe-hash <hash> --json` |
| Edit user-owned fields | `vbrew update <id> [--note "..."] [--status ...] --json` |
| Quick capture URL, local file, or prompt text | `vbrew add "<url\|file\|text>" [--clip-range "00:12-00:25"] [--note "..."] --json` |
| Resume pending or failed local media tasks | `vbrew process [id] --json` |
| Rebuild SQLite index from `card.md` files | `vbrew reindex --json` |
| Check `ffmpeg` / `yt-dlp` / library health | `vbrew doctor --json` |

## Card States

- `status`: `inbox` (not organized yet) / `ready` (**organized = findable**) / `archived`. `ready` does **not** mean a recipe exists.
- `has_vibe_recipe` / `vibe_recipe`: an optional, possibly old style recipe. Light organize never writes or rewrites it.
- `media_state`: per-step media status. `pending_desktop` on a `web` card means no screenshot yet — do not describe the page's visuals.
- `media_job.steps.<step>.duration_ms`: media processing time of each step's latest attempt. Report it separately from your own organize time.
- `organize_elapsed_ms`: recorded wall-clock time of the latest light organize pass.

## Reading Media: Use What You Can Actually Read

Pick inputs by your real capability in this session, and say which one you used.

- **Can read video (and audio)**: read `paths.original` — the whole file, or only the selected range / `clip_range`.
- **Can read images only**: read `paths.storyboard` for the overall arc, plus `vbrew frames <id> --range "<start>-<end>" --fps 4 --json` for the specific part you need.
- **Web cards**: read `paths.original` (full-page screenshot) or `paths.cover`, plus `paths.webTokens` for measured hex colors and declared fonts.
- **Image / prompt cards**: read `paths.original` (or `paths.cover`) and `card.source_prompt`.
- **`paths.preview` is only the first ≤ 12 seconds and is muted.** Never use it to represent the whole video or its audio.
- If local steps are `pending` or `failed`, run `vbrew process <id> --json` first; if they still fail, note the gap and work with what exists.
- If you could not read the media, do not describe visuals. Say so.

## Workflow A: Light Organize (default for "整理 VisualBrew 收件箱" / "重整理卡片")

1. **Fetch target card(s)**: `vbrew inbox --json` for a batch, or `vbrew get <id> --json` for one card. Keep the `recipe_hash`.
2. **Read what you can** (see "Reading Media"). Start timing this card here.
3. **Write back only these fields** with `vbrew enrich`:
   - `--title`: crisp, memorable title in the user's language.
   - `--plain-memory`: colloquial recall description matching how a human vaguely remembers it later.
   - `--tags`: a few searchable tags.
   - **Verifiable positions**: `--timestamps-file <path>` **together with `--append-timestamps`** (append-only; existing lines are never rewritten). Each line must point at something you actually saw, e.g. `- `00:16` 轨道收拢`. For web or image cards, name the visible region (e.g. "首屏 hero 区").
   - `--concepts`: a few **candidate** concepts (e.g. `镜头后拉`). They stay candidates — do not present them as confirmed terms, and do not merge look-alike concepts.
   - `--elapsed-ms`: your wall-clock time for this card.
   - Do **not** pass `--recipe` / `--recipe-file`. Do **not** pass `--timestamps` (it replaces the section).
4. **Preserve everything else.** `enrich` never touches `user_note`, `source_prompt`, custom sections, or an existing `vibe_recipe`; you keep timestamps by only ever appending. Manual marks and corrections stay as they are.
5. **Timing**: record every card's actual time. 15–30 seconds per card is an observation target, not a limit — report what you measured. Media processing time is separate (`media_job.steps.*.duration_ms`).
6. **Write safely**: pass `--expected-recipe-hash <recipe_hash>`. `enrich` marks the card `ready`. If it returns `"code": "CONFLICT"`, re-read `vbrew get <id> --json`, merge with the latest content, and retry with the new `recipe_hash`.

### What light organize must not do

- No fixed word count, no fixed number of shots or timestamps, no "zero dead frame" rule, no mandated rendering tools or frameworks.
- No invented facts: positions and descriptions must be checkable in the media you read.
- No recipe, no teaching essay, no design system — those belong to Workflow B or to the user's own project.

## Workflow B: Professional Breakdown (only on request)

Run this only when the user asks to learn a card. If the scope is not given, ask: **the whole card, or which range?**

1. `vbrew get <id> --json`, then read the media for the chosen scope by capability (the whole `paths.original`, or only that range; image-only → `vbrew frames <id> --range "<start>-<end>"`).
2. For each entry, in this order:
   - **What is visible** — plain language, e.g. "界面先占满画面，随后变小，周围出现多个窗口".
   - **What it may be called** — Chinese and English name, e.g. 镜头后拉 (Dolly Out) vs 变焦拉远 (Zoom Out).
   - **Basis and limits** — which visible cues support it, and what cannot be confirmed from the footage alone.
   - **Effect and fit** — why it works here, and when it would not.
   - **One editable creative sentence** the user can adapt for another project.
3. Keep three layers apart:
   - **Verifiable facts**: timecodes, visible changes, CSS declarations, measured values. State the evidence scope (e.g. "only the storyboard, no audio").
   - **Professional judgment**: cues and alternative explanations. Without a basis, keep an ordinary description instead of naming a term.
   - **Implementation suggestions**: never claim the original author used a specific plugin, software, or exact parameters.
4. Do not overwrite `vibe_recipe`, `source_prompt`, `user_note`, or existing timestamps. An old recipe is not a teaching conclusion.
5. Deliver the breakdown in the conversation. Write back only what the user wants to keep (positions via `--append-timestamps`, candidate concepts via `--concepts`).
6. If the breakdown is not done, fails, or needs a retry, the card stays capturable, organizable, searchable, and referenceable.

## Workflow C: Reference & Reuse

When the user asks you to build a website, graphic, or video inspired by a saved card:

1. `vbrew search --q "<keywords>" [--color <family>] [--visual-source ...] --json`, or `vbrew get <id> --json` when an ID is given.
2. **Deliver the source first**, before any recipe:
   - the selected original or clip: `paths.original` (for a clip card, `clip_range`), or the range the user picked;
   - the user's own choices: `card.frontmatter.user_note`;
   - measured data: `dominant_colors`, `duration_sec`, `webTokens` colors and fonts, existing timestamps.
3. **Read by capability** (see "Reading Media"). Image-only: `paths.storyboard` plus `vbrew frames` on the chosen range. Never treat the muted 12-second `paths.preview` as the whole video.
4. **Adapt, don't clone**: design around the target project's own story and content, and borrow only what you confirmed in the reference. The reference's own business widgets or plot beats are not a template. Attach an existing `vibe_recipe` only if the user wants it.
5. If a needed asset is missing or unreadable, say what is missing instead of filling the gap.
