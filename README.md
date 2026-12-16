# Media Engine

Put photos, colour swatches and short video clips in Obsidian notes. Media Engine can also file new images in an attachments folder as you add them.

[Download](https://github.com/whoisyonaa/media-engine/releases/latest) · [Русский](README.ru.md)

## Example: Last train

Mara has one line to say before a train pulls in at Canary Wharf. Here's the scene note, with photos and footage from the station.

### Set the location and the light

Run **Set banner for this note** and choose a photo of the entrance. Use **Insert moodboard** for the lighting reference, then add two colours and a note to the block. The glass stays blue-grey; the first warm light comes from the carriage.

![Last train note: the station entrance at night, an escalator photo, two colour swatches and a lighting note](docs/media/last-train-note.webp)

### Choose where to place the camera

Put two views of the escalators in an **Insert carousel** block. Click a thumbnail to switch views. To see both at once, set `lightbox: true`, open a photo and click **Compare**.

![The carousel on the first of two escalator photos, with arrows and thumbnails underneath](docs/media/opening-shot.webp)

![Compare shows both photos side by side: the upper escalators and the escalators at platform level](docs/media/compare-angles.webp)

### Mark when the headlights appear

Use **Insert video** to link the footage. In **Scene references**, select that video, name the clip and enter `0:05` and `0:09`. Click **Append clip to note**. The note now plays those four seconds without cutting the original file.

![A Jubilee line train entering Canary Wharf in the player, with the range 0:05 to 0:09 beneath it](docs/media/headlight-clip.webp)

[Watch the four seconds in the player](docs/media/clip-in-action.webp)

### File the next photo

In **Settings → Media Engine → Picture filter**, choose a destination. Here `platform-glass.jpg` lands in `Inbox/` and moves to `Attachments/Last train/`. The same note link still opens it.

<img src="docs/media/attachment-before.webp" width="720" alt="Before: platform-glass.jpg is in Inbox and the note link points there">

<img src="docs/media/attachment-after.webp" width="720" alt="After: the same note link opens platform-glass.jpg from Attachments/Last train">

For older files, run **Move all existing images to the target folder** to preview the move first. Obsidian can update links that include the old path if automatic link updates are on.

[Copy the example note](docs/media/last-train.md) · [Photo and video credits](docs/media/credits.md). Captured with Media Engine 1.2.0 and a demo vault in Chromium.

## Install

1. Download `main.js`, `manifest.json` and `styles.css` from the [release](https://github.com/whoisyonaa/media-engine/releases/latest). You need Obsidian 1.8.7 or later.
2. Put the files in `<vault>/.obsidian/plugins/media-engine/`. If you use another Obsidian config folder, use its `plugins` folder instead. Keep `data.json` if you're updating.
3. Reload Obsidian and turn on Media Engine under **Community plugins**.

Find the commands in Obsidian's command palette. If you select images along with a paragraph, Media Engine adds the block next to the selection and leaves your text alone. [Markdown syntax and options](docs/blocks.md)

## External media

Vault files work offline. By default, media from websites waits for you to click **Load media**. You can trust specific sites, load every link automatically or use vault files only. When a link loads, it contacts its host: YouTube uses `www.youtube-nocookie.com` and Vimeo uses `player.vimeo.com`. Media Engine doesn't upload note text or collect analytics.

Works on desktop and mobile, in English and Russian. Build with `npm ci --ignore-scripts` and `npm run check`. [Publishing notes](docs/publishing.md) · [MIT License](LICENSE)
