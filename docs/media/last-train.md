# Last train: example note

Copy the Markdown into a note. Put the photos from [the credits](credits.md) in a folder named `References/` and use the filenames shown. Convert the local copy of the arrival video to WebM if your Obsidian can't play Ogg video.

````md
---
banner: "[[References/entrance.jpg]]"
banner-height: 234
banner-y: 63
---

# Last train

Mara has one line to say before the train pulls in.

## Lighting references

```moodboard
![[References/strip-light.jpg|Fluorescent light on the escalator]]
#3F535D
#D1A369
> Keep the glass blue-grey. Save the warm light for the carriage.
columns: 4
layout: grid
gap: 9
```

## Opening shot

```carousel
![[References/from-concourse.jpg|A. From the concourse]]
![[References/from-platform.jpg|B. From the platform]]
thumbs: true
counter: true
height: 292
fit: cover
lightbox: true
autoplay: 0
```

## Headlights reach the platform doors

```video
![[References/Jubilee line - Canary Wharf.webm]]
start: 5
end: 9
```

Before writing the last line, check the platform doors: [[platform-glass.jpg]].
````

To try the file move, set Picture filter's target to `Attachments/Last train/`, enable JPEGs and paste the platform photo into `Inbox/` as `platform-glass.jpg`. Exclude `References/` if you want your existing files to stay there. Give the new photo a unique name so the short link still finds it after the move.
