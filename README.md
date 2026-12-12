# Media Engine

**One plugin for everything visual in your notes.** Media Engine bundles an image filter, moodboards, carousels, video embeds and note banners. Every feature is a separate module: switch on what you need, switch off the rest.

![Obsidian](https://img.shields.io/badge/Obsidian-1.4.10%2B-7C3AED?logo=obsidian&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)
![Mobile Ready](https://img.shields.io/badge/Mobile-Ready-blue)

## Languages

The interface follows the language of Obsidian: Russian and English are included, any other language shows English. Block options such as `columns` or `autoplay` are the same in every language.

## Modules

| Module | What it does |
| --- | --- |
| **Picture filter** | Moves every new image into one folder and keeps your links up to date. |
| **Moodboard** | Pinterest-style boards of images, colours and text notes. |
| **Carousel** | Many pictures in one slot: arrows, dots, swipe, autoplay, thumbnails. |
| **Video** | Local files, YouTube and Vimeo. Autoplay, loop, sound on or off. |
| **Banner** | A wide picture at the top of a note, set from a note property. |

Open **Settings → Media Engine** and use the toggles at the top. A disabled module does nothing, and its blocks are shown as plain code.

## Quick start

You never need to write code by hand. Open the command palette and run:

- **Insert moodboard** or **Insert carousel**: pick images from your vault with thumbnails.
- **Insert video**: pick a file, or paste a link.
- **Set banner for this note**: pick an image or paste a link.

Tip: select several image links in a note first, then run **Insert moodboard** or **Insert carousel** to wrap them.

## Resizing and alignment (moodboard, carousel, video, banner)

Works the way you know it from Image Converter, and the result is saved with the block:

- **Hover toolbar:** buttons for left, center and right alignment, and a menu with more options.
- **Drag the corner handle** that appears when you hover a block.
- **Alt + mouse wheel** over a block.
- **Right-click** for width presets (25, 50, 75, 100 %), alignment, and module options.

## Moodboard

````
```moodboard
![[castle.png]]
![[forest.jpg]]
https://example.com/photo.jpg
#EAAC08
> A note card with text
columns: 3
```
````

Lines can be vault images, web links, colour swatches (`#EAAC08`) or note cards (`> text`).

| Option | Values | Default |
| --- | --- | --- |
| `columns` | 1 to 8 | 3 |
| `layout` | `masonry`, `grid` | `masonry` |
| `gap` | pixels | 8 |
| `radius` | pixels | 8 |
| `lightbox` | `true`, `false` | `true` |
| `width`, `align` | `50%`, `400`, `left`, `center`, `right` | 100 %, center |

## Carousel

````
```carousel
![[one.png]]
![[two.png]]
![[three.png]]
autoplay: 4
thumbs: true
```
````

| Option | Values | Default |
| --- | --- | --- |
| `autoplay` | seconds, `0` is off | 0 |
| `loop` | `true`, `false` | `true` |
| `arrows`, `dots`, `thumbs`, `counter` | `true`, `false` | on, on, off, off |
| `ratio` | `auto`, `16/9`, `4/3`, `1` | `auto` |
| `height` | pixels (overrides ratio) | none |
| `maxheight` | pixels, the limit in auto mode | 640 |
| `fit` | `cover`, `contain` | `cover` |
| `effect` | `slide`, `fade` | `slide` |
| `lightbox` | `true`, `false` | `false` |

In `auto` mode the frame follows the proportions of the slide on screen and changes height smoothly, so a square picture followed by a 16:9 one is never cropped. Very tall pictures are scaled down to `maxheight`.

Swipe or drag to flip. Arrow keys work while the carousel is focused. Autoplay pauses on hover and when the carousel is off screen.

## Video

````
```video
![[trailer.mp4]]
autoplay: true
muted: true
loop: true
controls: false
```
````

The first line can also be a YouTube or Vimeo link.

| Option | Values | Default |
| --- | --- | --- |
| `autoplay` | `true`, `false` | `false` |
| `muted` | `true`, `false` | `false` |
| `loop` | `true`, `false` | `false` |
| `controls` | `true`, `false` (false gives a small play and sound button) | `true` |
| `poster` | image link | none |
| `start` | seconds | 0 |
| `pause-offscreen` | `true`, `false` | `true` |
| `ratio` | for YouTube and Vimeo | `16/9` |

If the browser blocks autoplay with sound, the video starts muted and the sound button lets you turn it on.

## Banner

Run **Set banner for this note**, or right-click an image in the file explorer and choose **Set as banner of the current note**.

By default nothing is added to the note itself: the plugin keeps the banner data and moves it along when you rename a note. If you prefer banners to travel with the notes, turn on **Save banners inside the note** and they are written to the note properties:

```yaml
banner: "[[mountains.jpg]]"
banner-height: 260
banner-align: left
```

You can also write these properties by hand; a banner written in a note always wins.

Hover the banner for its toolbar: change the picture, reposition it, align it left, center or right, or remove it. Drag the corner to change the width and the bottom edge to change the height. Right-click for more: height presets, fill or show the whole picture, stretch across the whole pane, reset.

By default the height is **auto**: the whole picture is shown in its own proportions, so it never looks cropped. Dragging the bottom edge switches that banner to a fixed height. Everything has a default in settings: height, width, alignment, picture fit, pane width and rounded corners.

## Picture filter

Handles pasted, dropped, imported and synced images.

- **Links stay intact:** moves go through Obsidian's file manager, so `![[image.png]]` and `![](image.png)` are updated.
- **No overwrites:** name clashes become `image 1.png`, `image 2.png`, and so on.
- **Out of sight:** optionally hide the target folder in the file explorer.
- **Bulk cleanup:** run **Move all existing images to the target folder**.

Supported formats: `png` `jpg` `jpeg` `webp` `gif` `svg` `avif` `bmp` `ico` `tif` `tiff` `heic` `heif`. The list is editable.

Good to know:

- Turn on **Settings → Files and links → Automatically update internal links**, otherwise Obsidian asks before updating links.
- Bulk moving cannot be undone in one step. Back up your vault first.

## Installation

### BRAT

1. Install and enable **BRAT** from Community Plugins.
2. Choose **Add beta plugin** and enter `whoisyonaa/media-engine`.
3. Enable **Media Engine**.

### Manual

1. Download `main.js`, `manifest.json` and `styles.css` from the latest [release](https://github.com/whoisyonaa/media-engine/releases).
2. Copy them to `<vault>/.obsidian/plugins/media-engine/`.
3. Reload Obsidian and enable the plugin under **Community plugins**.

### Build from source

```bash
npm i && npm run build
```

## Notes

- Blocks are normal fenced code blocks, so your notes stay plain Markdown. Without the plugin they show as code.
- YouTube and Vimeo players need an internet connection and are shown by the provider.
- No network requests are made by the plugin itself, and it has no runtime dependencies.

## License

[MIT](LICENSE)
