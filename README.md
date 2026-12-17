# Media Engine

[Русский](README.ru.md)

Media Engine is an Obsidian desktop and mobile plugin by whoisyona. It has English and Russian UI and requires Obsidian >=1.8.7.

There is no released 1.2.3 asset yet. The 1.2.3 source on `main` is validated. Previous packages: [Releases](https://github.com/whoisyonaa/media-engine/releases/latest).

## Install current source

```sh
npm ci --ignore-scripts
npm run check
```

Copy `main.js`, `styles.css`, and `manifest.json` into `<vault>/.obsidian/plugins/media-engine/`, then enable Media Engine under Community plugins. Preserve `data.json` when upgrading.

## What it does

1. **Picture filter** auto-files newly added images into the selected folder, moves them in the vault, and keeps note links. Preview bulk moves.
2. **Moodboard** groups images, swatches, and notes.
3. **Carousel** flips through images and video with arrows, dots, or thumbs. Click an image and use Compare to see two photos side by side. It has smoother transitions and 44 px dots on touch screens.
4. **Video and scene references** support timestamps and short ranges without editing the original. Scene references helps save video clips and frame references.
5. **Banner** sets a cover for a note.

Block syntax is in [docs/blocks.md](docs/blocks.md).

Local files work offline. External media wait for Load media by default and connect to the source host when enabled. There are no analytics and no uploads of note text.

## 1.2.3 screenshots

Version 1.2.3 prevents ITS grid callout CSS from clipping an image, including on hover, while preserving the standard theme.

![Same test station assets selected in ITS picker](docs/media/its-picker-1.2.3.webp)
*Same test station assets selected in ITS picker.*

![Carousel inside ITS grid callout](docs/media/its-carousel-1.2.3.webp)
*Carousel inside ITS grid callout.*

![Same carousel in Default theme](docs/media/default-carousel-1.2.3.webp)
*Same carousel in Default theme.*

These refreshed Obsidian desktop 1.2.3 screenshots use only a test vault and Canary Wharf photo crops, not documentation mockups.

## Example

The [Last train](docs/media/last-train.md) example uses real licensed Canary Wharf images; see [credits](docs/media/credits.md). For a film scene note, pick references, compare camera angles, mark headlights 0:05–0:09, and file the next photo. Older screenshots in the example show other workflows and are not 1.2.3.

Mobile accessible space is tested in Chromium emulation, not in mobile Obsidian ITS QA.

MIT license: [LICENSE](LICENSE).
