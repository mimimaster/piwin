# ADR 0104: Provider-neutral Web Image Search and Inline Session Media

## Status

Accepted — 2026-11-29.

## Context

`web_search` returns text hits (`title`, `url`, `snippet`) with no image field, while `web_fetch` rejects non-text bodies. Previously, a model could only call `web_image` on a guessed webpage or direct image URL without first searching and inspecting image candidates. Meanwhile, Desktop enforces a strict `img-src` CSP (`'self' asset: http://asset.localhost https://asset.localhost blob: data:`), so external `https://` Markdown images are intentionally blocked.

## Decision

### 1. Contracts-first capability matrix & image search chain (`@piwin/contracts`)

- `packages/contracts/src/web-image-search.ts` defines `WebSearchSourceCapabilities`, `getWebSearchSourceCapabilities`, `ImageSearchHit`, `ImageSearchResult`, `ImageSearchDiagnostics`, and the pure routing function `buildImageSearchChain`.
- Every `WebSearchSourceKind` declares whether it has native image search:
  - Native image adapters: `brave` (`/res/v1/images/search`), `tavily` (`include_images` + `include_image_descriptions`), `searxng` (`categories=images`), `duckduckgo` (`vqd` + `/i.js`), `http` (`mode: 'images'`), and `cli` (when `args` includes `{{mode}}`).
  - Web-only sources (such as `devin`, or `cli` without `{{mode}}`) declare `nativeImages: false` and participate seamlessly through `page-extract-fallback`.
- `buildImageSearchChain` orders steps as `image-sources` → `duckduckgo-images` (omitted when `duckduckgo` is already enabled or policy is `native-only`) → `page-extract-fallback` (runs `webSearchWithDiagnostics`, including `devin` and model-native search, then extracts deduplicated `og:image` / `twitter:image` / `<img>` candidates under SSRF checks).

### 2. Two-step tool surface (`@piwin/tools-web` + `@piwin/host-runtime`)

- **`web_image_search`** (read-only, `family: 'web-search'`, permission `network:web_search`): searches candidate images via `ImageSearchProvider` and returns structured `ImageSearchHit[]` metadata without writing to disk.
- **`web_image`** (`family: 'web-fetch'`, permission `network:web_fetch`): upgraded to accept either a single `url` (backwards-compatible) or `items[]` (up to 4 images concurrently). Downloaded bitmaps are validated (SSRF, 8 MiB max, no SVG), persisted into `~/.piwin/media`, and emitted with optional `sourceUrl`, `sourceTitle`, and `caption` on `MediaAttachmentRef`.

### 3. Zero-external-CSP display & inline Markdown (`apps/desktop`)

- **Source attribution**: Assistant `MediaPreview` cards display a clickable `.media-preview-source` link for validated `http(s)` `sourceUrl`s using `openExternalLink`.
- **Inline Markdown (`piwin-media://<mediaId>`)**: `MarkdownView` allows `piwin-media` in `rehype-sanitize`'s `protocols.src`, and `markdown-streamdown.tsx` renders matching images through `InlineSessionMediaImage` → `MediaPreview`, preserving local `asset:`, remote Host `media/read`, lightbox, toolbar, and attribution with zero CSP relaxation.
- **Bottom-tray deduplication**: `ChatMessageRow` and `ConversationResponseContent` exclude `mediaId`s already referenced via `piwin-media://<mediaId>` in the assistant prose from the trailing `<MessageAttachments>` grid.
- **Artifact integration**: `web_image` also reminds models that persisted images can be embedded inside HTML Artifacts via `<img data-piwin-media="<mediaId>">`.
- **Remote & mobile parity (2026-11-30)**:
  - `projectRemoteTranscriptAttachments` preserves validated `http(s)` `sourceUrl`, redacted `sourceTitle`, and redacted `caption` on remote transcript responses and live `transcript/append` / event pushes, rewriting all Host filesystem paths to `remote-asset:<id>`.
  - `mobile-tauri` shells never route vault paths through `convertFileSrc` / `homeDir()`, falling back cleanly to `media/read`, and `apps/mobile` Classic (`MobileMarkdown`, `TurnBlock`, `UserCard`) renders `piwin-media://<mediaId>` and session image attachments via `media/read` as well.
