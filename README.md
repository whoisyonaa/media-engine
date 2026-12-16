# Media Engine

Sort media automatically, build moodboards and carousels, add banners, and collect scene references and video clips in Obsidian.

[Get the release](https://github.com/whoisyonaa/media-engine/releases/latest) · [Block examples](docs/blocks.md) · [Русский](README.ru.md)

![Four abstract film frames in dusk colours](docs/media/fieldwork.svg)

## A visual note

![A note with a wide banner, a moodboard of an image, a colour and a text card, then a carousel with thumbnails and a slide counter](docs/media/visual-note.png)

*A banner, a board and a carousel in the same note. All screenshots use sample files in a browser preview, not a personal vault.*

| Feature | What you can do |
| --- | --- |
| **Picture filter** | Route new files to a folder automatically. Choose which extensions and folders to include. Review a list before moving existing files in bulk. |
| **Moodboard** | Put photos, colours, text cards and video on a board. Open a picture to compare it with another. |
| **Carousel** | Browse images and videos with arrows, a swipe or the keyboard. Use thumbnails, a slide number, or optional autoplay. |
| **Video** | Play files from your vault, direct video links, YouTube and Vimeo. Mark a start and end for a clip without editing the original file. |
| **Banner** | Put an image at the top of a note and adjust its width, height and crop. New banners can use note properties or plugin settings. |
| **Scene references** | Collect local files from a note or its folder, check where the folder uses a reference, and copy a Markdown list. |

## Try it in a note

Run **Insert moodboard**, **Insert carousel**, **Insert video**, or **Set banner for this note** from the command palette. When a selection includes prose, Media Engine adds a board or carousel next to it and keeps the original text. The **More options** button has size and alignment controls. Each feature has its own switch in **Settings → Media Engine**.

### Sort files and compare frames

<p>
  <img src="docs/media/filter-preview.png" width="500" alt="The Picture filter's bulk preview lists three files and their destination before a move">
</p>

Automatic sorting does not interrupt you. The **Move all existing images to the target folder** command is separate: it shows the list first. Identical names do not overwrite each other. Link updates follow your Obsidian settings; Media Engine also remembers recent moves for links in its own blocks.

<p>
  <img src="docs/media/compare-phone.png" width="375" alt="Two photographs with captions and navigation buttons side by side in the mobile-sized image viewer">
</p>

Open a picture from a moodboard or carousel and choose **Compare**. The first frame stays put while you flip through the others.

### Make a clip for a scene

Open **Scene references** in a note. Pick a local video, name the moment you want to keep and enter its start and end. The command appends a playable clip to the note. The same panel can copy a reference list or search up to 200 notes in the current folder, only when you ask.

<p>
  <img src="docs/media/clip-form.png" width="495" alt="Scene references form naming a clip Light on the platform, from 0:01 to 0:02">
</p>

<p>
  <img src="docs/media/clip-playback.png" width="620" alt="The resulting local video clip stopped at the end of its marked 0:01 to 0:02 range">
</p>

## Install

**Requires Obsidian 1.8.7 or later.** Desktop and mobile; English and Russian.

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest GitHub release](https://github.com/whoisyonaa/media-engine/releases/latest).
2. Put them in the `media-engine` folder under your vault's community plugins folder (normally `.obsidian/plugins/`). If updating, keep your existing `data.json`.
3. Reload Obsidian and enable Media Engine in **Settings → Community plugins**.

## Privacy and network

Your vault files work offline. By default, an external image, video or player waits for **Load media**. You can choose vault files only, allow known hostnames, or load external media automatically. When permitted, direct links contact their host; YouTube and Vimeo embeds use `www.youtube-nocookie.com` and `player.vimeo.com` respectively and may load their own resources.

Media Engine does not send note text or collect telemetry, and it does not read files outside your vault. Copying a reference list writes to the clipboard only on a click.

<p>
  <img src="docs/media/load-on-click.png" width="275" alt="A placeholder names the test server and offers a Load media button in place of a remote picture">
</p>

Build from source with `npm ci --ignore-scripts` and `npm run check`. See [publishing notes](docs/publishing.md) and the [MIT License](LICENSE).
