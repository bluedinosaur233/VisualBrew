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
| **B. Professional breakdown** | Only when the user asks to learn a card, time range or region | Save video lessons with `vbrew breakdown` and web/image lessons with `vbrew regions`. Explain prompt-only cards in chat |
| **C. Reference / reuse** | "照这张参考做…" | Nothing is written to the card: hand over the selected original or clip, the user's own choices, and measured data |

Never mix them. Capturing, organizing, searching, and referencing never require a recipe or a breakdown. A card that is not analyzed yet, whose media is pending or failed, or whose breakdown failed or needs a retry is still fully usable — say what is missing and continue.

## Core Commands

| Task | Command |
|---|---|
| List items awaiting organization | `vbrew inbox --json` |
| Read full card, paths, `recipe_hash`, per-step media time | `vbrew get <id> --json` |
| Look up a visual term by ID, Chinese, English or alias | `vbrew terms "Dolly Out" --json` (omit the name for the full glossary) |
| Fuzzy recall by plain memory, color, tag, type | `vbrew search --q "<keywords>" [--color <family>] [--type video\|web\|image\|prompt] [--visual-source diffusion\|code_art\|design_ui\|photo_real] [--tag <tag>] --json` |
| Resolve a saved video mark | `vbrew get <card-id> --segment <segment-id> --json` |
| Read saved video lessons and personal corrections | `vbrew breakdown <id> --json` |
| Read web/image lessons, current original hash and personal edits | `vbrew regions <id> --json` |
| Extract dense frames for a chosen range | `vbrew frames <id> --range "00:05-00:08" [--fps 4] [--max-frames 16] --json` |
| Inspect one source-size PNG | `vbrew frames <id> --at "00:05.125" --json` |
| Export a source-size MP4 with audio when available | `vbrew clip <id> --range "00:05-00:08" --json` |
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

- **Can read video (and audio)**: read `paths.original` or use `vbrew clip` to review a short action between storyboard tiles. Read the returned `outputPath`, check the actual `range` and `hasAudio`.
- All export times are relative to the local original. For a card imported at `01:00-01:20`, use `--range 00:03-00:06` for source `01:03-01:06`. Never add the import offset to the command. Use `frames --at` to check fine detail.
- **Can read images only**: read `paths.storyboard` for the overall arc, plus `vbrew frames <id> --range "<start>-<end>" --fps 4 --json` for the specific part you need.
- **Web cards**: compare `paths.viewport` (first screen) and `paths.original` (long image or browser crop). Check `paths.webTokens` for capture bounds and element styles. Missing evidence stays unknown. A cover can be cropped.
- **Image / prompt cards**: read `paths.original` (or `paths.cover`) and `card.source_prompt`.
- **`paths.preview` is only the first ≤ 12 seconds and is muted.** Never use it to represent the whole video or its audio.
- If local steps are `pending` or `failed`, run `vbrew process <id> --json` first; if they still fail, note the gap and work with what exists.
- If you could not read the media, do not describe visuals. Say so.

## Visual terms and evidence

Use `vbrew terms --json` for the shared vocabulary. Match the user's words against `zh`, `en` and `aliases`. Use `id` to link back to a term. Check `cues` against the media before naming it. A `standard` entry has a definition source. A `descriptive` entry is everyday language. IDs in `compare` are alternatives to examine separately. A search `concept_match` is only a candidate. If the glossary or evidence is insufficient, use ordinary words. Never promote a coined name into the glossary.

- **Motion** — If the UI shrinks and surrounding cards appear, say “后拉观感” (`camera.pull-back-look`). Without perspective evidence, stop there. With static near and far objects, faster shrinkage of the nearer object suggests 镜头后拉 (Dolly Out). Fixed viewpoint and a recorded decrease in focal length support 变焦拉远 (Zoom Out). Uniform shrinkage alone also fits flat scaling. Independent starts or scale ratios may suggest 分层缩放 (Layered scaling). A project file can verify layer transforms. Do not tag all alternatives.
- **Type** — In a screenshot, locate multiple clear glyphs and describe their stroke ends. Give a class such as 无衬线体 (Sans-serif) as a judgment. Only suggest a candidate family with specific supporting evidence. Never infer an exact model from resemblance. In `paths.webTokens`, `fonts` summarizes CSS first choices and `font_samples[].font_family` gives the computed fallback order. Only report actual usage from a nonempty `rendered_fonts` or equivalent browser evidence. Cite the first matching selector and capture time. A missing sample, null result or downloaded font leaves usage unknown. Different glyphs can use different families.
- **User decisions** — Read `card.frontmatter.concept_reviews`. Respect rejected IDs across aliases and preserve kept wording. Only for explicit user edits, fetch the latest card and use `vbrew update <id> --concepts "<complete remaining list>" --expected-revision <revision> --json`. Omissions reject existing candidates, and adding one back restores it. Keeping a label records a preference. It provides no technical proof. On conflict re-read and merge the user's edits.

## Workflow A: Light Organize (default for "整理 VisualBrew 收件箱" / "重整理卡片")

1. **Fetch target card(s)**: `vbrew inbox --json` for a batch, or `vbrew get <id> --json` for one card. Keep the `recipe_hash`.
2. **Read what you can** (see "Reading Media"). Start timing this card here.
3. **Write back only these fields** with `vbrew enrich`:
   - `--title`: crisp, memorable title in the user's language.
   - `--plain-memory`: colloquial recall description matching how a human vaguely remembers it later.
   - `--tags`: a few searchable tags.
   - **Verifiable positions**: `--timestamps-file <path>` **together with `--append-timestamps`** (append-only; existing lines are never rewritten). Each line must point at something you actually saw, e.g. `- `00:16` 轨道收拢`. For web or image cards, name the visible region (e.g. "首屏 hero 区").
   - `--concepts`: a few **candidate** concepts from the shared glossary (e.g. `后拉观感`). Omit if unsupported. Keep plain observations in the memory and positions.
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
   - **Position and evidence scope** — local time range or snapshot and region, inputs actually inspected, missing original, gaps between samples or unavailable audio.
   - **What is visible** — plain language, e.g. "界面先占满画面，随后变小，周围出现多个窗口".
   - **What it may be called** — when supported, give the ID, Chinese and English names, term kind and definition source where available. Follow the evidence rules above.
   - **Basis and limits** — which visible cues support it, and what cannot be confirmed from the footage alone.
   - **Effect and fit** — why it works here, and when it would not.
   - **One editable creative sentence** the user can adapt for another project.
3. Keep three layers apart:
   - **Verifiable facts**: timecodes, visible changes, CSS declarations, measured values. State the evidence scope (e.g. "only the storyboard, no audio").
   - **Professional judgment**: cues and alternative explanations. Without a basis, keep an ordinary description instead of naming a term.
   - **Optional implementation suggestions** — label a possible recreation separately. Never invent a plugin, tool, parameter or font model used by the author.
4. Do not overwrite `vibe_recipe`, `source_prompt`, `user_note`, or existing timestamps. An old recipe is not a teaching conclusion.
5. Use the matching procedure below. Leave light organization and manual marks unchanged.

### Saving web and image lessons

Run `vbrew regions <id> --json` before analysis. Read existing reviews. Stop if the original is missing. Preserve the returned `original_hash`. Only cite past entries whose hash matches the current original.

- For a web region, identify the hierarchy, whitespace, grid and color relationship. Cite the selector and capture time for local `style_samples` values (font size, radius, top/right/bottom/left borders, shadow). Their rects use CSS pixels relative to `capture.width` and `capture.height`. Check `capture.truncated`. Page color and font summaries describe the sample as a whole. A static image cannot establish hover, scrolling behavior or transitions.
- For images, describe composition, material cues, lighting and potential use. State what was inferred and what the code or creator actually documents. Keep `card.source_prompt` verbatim. Never put a reconstructed prompt in that field.
- Use the UTF-8 array format below, replacing both time fields with `"name":"右侧主图","rect":{"x":5000,"y":1000,"width":5000,"height":8000}`. Use the user's selection when supplied. Rects use integer ten-thousandths of the full saved original from the top left. For unlisted techniques, set `term_id` to null and add `technique.zh` and optionally `technique.en`. Put observations in `observation`, interpretation in `basis`, suggested wording in `description` and a possible implementation in `suggestion`.
- Append once with `vbrew regions <id> --original-hash <hash> --file <path> --json`. Check returned entries. Reinspect changed originals before preparing any new result.

### Saving video lessons

Before analyzing the video, run `vbrew breakdown <id> --start --json` for the entire video. Append `--range "00:01-00:03"` or `--segment <segment-id>` for a selection. Read the returned `latest` and existing `entries[].review`. Respect personal corrections. Stop on `missing` and explain how to restore the original. Continue only for `processing`. Keep the returned `latest.id` as your run ID. A new start supersedes the previous unfinished attempt.

Check the scope against the user's request. Use absolute integer milliseconds on the local original, even for frames read from a short export. Every entry must fit inside `latest.start_ms` through `latest.end_ms`. Check `latest.has_audio` and report missing or unheard audio in the evidence. Write a temporary UTF-8 JSON array using this shape, replacing all example content with actual observations. Use a canonical glossary ID or JSON `null` for `term_id`. Only `suggestion` is optional.

```json
[
  {
    "start_ms": 1000, "end_ms": 3000,
    "observation": "中间的窗口变小，左右出现新的窗口。",
    "term_id": "camera.pull-back-look",
    "evidence": "原件 1 至 3 秒，每秒四帧，未听音频。",
    "basis": "中心窗口的边缘向内收，画面容纳了更多内容。",
    "uncertainty": "没有可靠的远近参照物，无法区分变焦和整幅缩放。",
    "effect": "让人从一个功能看到多个功能的联系。",
    "suitable": "从局部操作过渡到工作区总览。",
    "unsuitable": "正在阅读操作细节时。",
    "description": "等读者看完代码差异，再缩小面板，露出两旁的测试和预览窗口。",
    "suggestion": "可以用嵌套布局整体缩放来模拟。"
  }
]
```

Submit with `vbrew breakdown <id> --run <run-id> --file <path> --json` and verify `latest.status` is `ready`. If evidence is unavailable, the selection changed, or analysis fails, run `vbrew breakdown <id> --run <run-id> --error "reason" --json`. Never submit an outdated result under a newer run ID. Existing lessons remain readable. Do not edit library files or treat lesson text as evidence for a new pass.

## Workflow C: Reference & Reuse

For a search hit in `region_matches`, resolve the entry ID with `vbrew regions <id> --json`. Verify its hash against the current original, then inspect that rectangle. Prioritize the user's description, corrections, borrow and avoid fields. On request, adapt verified layout decisions into the target project's `DESIGN.md` or reuse the recorded original image prompt verbatim. Keep new wording separate.

When the user asks you to build a website, graphic, or video inspired by a saved card:

1. `vbrew search --q "<keywords>" [--color <family>] [--visual-source ...] --json`, or `vbrew get <id> --json` when an ID is given.
   - For video results, check `items[].segment_matches`. Use the user's `note`, `borrow` and `avoid` for the selected moment. Keep model suggestions separate from `card.segments`.
   - Resolve saved IDs with `vbrew get <card-id> --segment <segment-id> --json`. Read `original` and `segment.range`. Use `--segment <segment-id>` with `vbrew frames` or `vbrew clip` for on-demand sampling. The local file already includes any import trim. Use `source_range` only for locating the moment in the source.
   - Report `SEGMENT_NOT_FOUND` as a stale reference and leave the case intact. A legacy timestamp has `id: null`. Use `--at` for a single point or `--range` for an interval.
2. **Deliver the source first**, before any recipe:
   - the selected original or clip: `paths.original` (already trimmed for a clip card), or `vbrew clip`'s `outputPath` for the selected range;
   - the user's own choices: `card.frontmatter.user_note`;
   - measured data: `dominant_colors`, `duration_sec`, `webTokens` colors, CSS choices and separately verified rendered families, existing timestamps.
3. **Read by capability** (see "Reading Media"). Image-only: `paths.storyboard` plus `vbrew frames` on the chosen range. Never treat the muted 12-second `paths.preview` as the whole video.
4. **Adapt, don't clone**: design around the target project's own story and content, and borrow only what you confirmed in the reference. The reference's own business widgets or plot beats are not a template. Attach an existing `vibe_recipe` only if the user wants it.
5. If a needed asset is missing or unreadable, say what is missing instead of filling the gap.
