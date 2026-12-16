# Media Engine block examples

You can insert any block from the command palette and edit the Markdown afterwards. Options stay in English regardless of the interface language.

## Moodboard

````md
```moodboard
![[Platform.png]]
![Overhead shot](https://example.com/shot.jpg)
#A16B54
> Bring the light back to the edge of the platform.
columns: 3
layout: grid
```
````

Options: `columns` (1–8), `layout` (`grid` or `masonry`), `gap`, `radius`, `lightbox`, `autoplay`, `width`, `align`. Image and video files, web image links, colour swatches and text cards can share one board. A remote link waits for your network preference.

## Carousel

````md
```carousel
![[Platform.png]]
![[Train.webp]]
![[Tunnel.png]]
thumbs: true
counter: true
```
````

Options: `ratio` (`auto`, `16/9` and similar), `height`, `maxheight`, `fit` (`cover` or `contain`), `effect` (`slide` or `fade`), `autoplay` in seconds, `loop`, `arrows`, `dots`, `thumbs`, `counter`, `lightbox`, `width`, `align`. Arrow keys, Home and End work when the carousel is focused. Use the pause button if autoplay is enabled. Reduce Motion prevents automatic playback when the note opens.

## Video

````md
```video
![[Station.webm]]
title: The camera leaves the platform
start: 15
end: 28
```
````

Options: `start` and `end` in seconds, `title`, `poster`, `autoplay`, `muted`, `loop`, `controls`, `pause-offscreen`, `ratio`, `width`, `align`. Bounds are intended for local files. Playback behaviour varies by provider for YouTube and Vimeo. The plugin respects Reduce Motion for video autoplay.

## Banner

Set a banner with the command palette or from a file's context menu. **Save banners inside the note** applies to new banners; editing an existing banner keeps it in its original store. Existing note properties still work:

```yaml
banner: "[[Platform.png]]"
banner-height: 260
banner-align: left
```
