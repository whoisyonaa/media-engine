# Media Engine

Media Engine files new images in the folder you choose. In your Obsidian notes, you can put references on a moodboard, browse them in a carousel, set a banner or play a short piece of a video.

[Download](https://github.com/whoisyonaa/media-engine/releases/latest) · [Русский](README.ru.md)

## Quick start

1. Download `main.js`, `manifest.json` and `styles.css` from the [release](https://github.com/whoisyonaa/media-engine/releases/latest). You need Obsidian 1.8.7 or later.
2. Put the files in `<vault>/.obsidian/plugins/media-engine/`. If you use a different Obsidian config folder, put `media-engine` in its `plugins` folder instead. Keep `data.json` if you're updating.
3. Reload Obsidian and turn on Media Engine under **Community plugins**.

In **Settings → Media Engine → Picture filter**, choose where new files should go and which extensions to move. To put media in a note, open the command palette and run **Insert moodboard**, **Insert carousel**, **Insert video** or **Set banner for this note**. When you select images along with a paragraph, Media Engine adds the block next to the selection and leaves your text alone.

[Markdown examples for boards, carousels, videos and banners](docs/blocks.md)

## What it looks like

![Botticelli's Annunciation as the banner, Campin and Memling on the moodboard, and a carousel below](docs/media/visual-note.webp)

Botticelli's panel is the banner. The board holds two paintings and a note about the rooms they depict. The carousel below runs through all three works. Tap or click a picture and choose **Compare** to keep one painting in view while you look at another.

<img src="docs/media/compare-phone.webp" width="392" alt="Campin's Merode Altarpiece next to Botticelli's Annunciation in the comparison viewer">

New files with matching extensions move on their own. Use **Move all existing images to the target folder** when you want to tidy an old folder. That command shows the list before moving anything. If two images have the same name, one gets a number.

<img src="docs/media/filter-preview.webp" width="500" alt="Bulk move preview with three painting files going to Art/Annunciation">

Open **Scene references** to collect files linked in the note, copy their links or look for a reference in nearby notes. Pick a local video, enter the start and end, and append a named clip. The video file stays as it was.

<img src="docs/media/clip-form.webp" width="500" alt="Scene references form marking a clip from 0:02 to 0:04">
<img src="docs/media/clip-playback.webp" width="620" alt="The resulting clip showing Hans Memling's Annunciation with its time range below the player">

These are screenshots of Media Engine 1.2.0 running in a browser with a demo note. The local video is a slideshow made from [three CC0 scans from The Met](docs/media/credits.md).

## External media

Files in the vault work offline. By default, a picture or video from a website waits for you to click **Load media**. You can trust specific sites, load every link automatically or load vault files only. When a link loads, it contacts its host; YouTube uses `www.youtube-nocookie.com` and Vimeo uses `player.vimeo.com`. Media Engine doesn't upload note text or collect analytics.

Works on desktop and mobile. English and Russian are included. Build with `npm ci --ignore-scripts` and `npm run check`. [Publishing notes](docs/publishing.md) · [MIT License](LICENSE)
