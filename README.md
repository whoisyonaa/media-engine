# Media Engine
[Русский](README.ru.md)

Media Engine is an Obsidian plugin by whoisyona for planning and presenting media. It requires Obsidian 1.8.7 or newer, runs on desktop and mobile, and speaks Russian and English. Local vault media works offline; online media waits for a click unless you change the setting.

## Last train

Start the [Last train note](docs/media/last-train.md) with an entrance banner as its note cover and a reference moodboard of station images, color swatches and notes.

![Banner and moodboard](docs/media/last-train-note.webp)

Open the Moodboard image picker and select two station photos for the lighting reference.

![Selecting reference images](docs/media/picker-standard.webp)

For the next shot, Picture filter can file `platform-glass.jpg` from Inbox into Attachments/Last train while the note link still works, and existing images can be previewed before the bulk move.

![Inbox before filing](docs/media/attachment-before.webp)

![Filed attachment](docs/media/attachment-after.webp)

Build a Carousel from slide images and video, with thumbnails, and compare two angles side by side.

![Single carousel](docs/media/default-carousel-1.2.3.webp)

![Two angles side by side](docs/media/compare-angles.webp)

Clip the train headlights from 0:05 to 0:09 without editing the original.

![Headlight playback range](docs/media/headlight-clip.webp) Scene references saves that clip and references frames. See the [clip in action](docs/media/clip-in-action.webp).

Install from the [latest release](https://github.com/whoisyonaa/media-engine/releases/latest): copy main.js, styles.css and manifest.json into `<vault>/.obsidian/plugins/media-engine/`, preserve data.json, then enable Community plugins. For current source, run `npm ci --ignore-scripts` and `npm run check`. Block syntax: [docs/blocks.md](docs/blocks.md). License: [LICENSE](LICENSE). Image credits: [docs/media/credits.md](docs/media/credits.md).
