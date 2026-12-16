import { App, MarkdownPostProcessorContext, MarkdownView, Notice, TFile } from "obsidian";
import { t } from "../i18n";

interface Range {
  /** The opening and closing fence lines, inclusive. */
  start: number;
  end: number;
}

const normalized = (value: string) => value.replace(/\r\n/g, "\n");

const opening = /^\s{0,3}(`{3,}|~{3,})[ \t]*([\w-]*)/;
function sameContents(lines: string[], range: Range, source: string): boolean {
  return lines.slice(range.start + 1, range.end).join("\n").trim() === normalized(source).trim();
}

/**
 * Scan complete fences once, skipping the contents of unrelated code blocks. An
 * offset alone isn't proof of which block to edit if two blocks look identical.
 */
export function locate(lines: string[], lang: string, source: string, hint: Range | null, snapshot?: string): Range | null {
  const candidates: Range[] = [];
  let fence: { start: number; marker: string; lang: string } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!fence) {
      const match = opening.exec(line);
      if (match) fence = { start: i, marker: match[1], lang: match[2].toLowerCase() };
    } else {
      const trimmed = line.trim();
      if (trimmed.length < fence.marker.length || trimmed[0] !== fence.marker[0] || Array.from(trimmed).some((char) => char !== fence?.marker[0])) continue;
      const range = { start: fence.start, end: i };
      if (fence.lang === lang && sameContents(lines, range, source)) candidates.push(range);
      fence = null;
    }
  }
  if (candidates.length === 1) return candidates[0];
  if (hint && snapshot !== undefined && snapshot === lines.join("\n")) {
    return candidates.find((range) => range.start === hint.start && range.end === hint.end) ?? null;
  }
  return null;
}

export class BlockRef {
  private hint: Range | null;
  private snapshot: string | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private active = true;

  constructor(
    private readonly app: App,
    private readonly ctx: MarkdownPostProcessorContext,
    el: HTMLElement,
    readonly lang: string,
    private source: string,
  ) {
    const info = ctx.getSectionInfo(el);
    this.hint = info ? { start: info.lineStart, end: info.lineEnd } : null;
    this.snapshot = info?.text ? normalized(info.text) : undefined;
  }

  dispose(): void {
    this.active = false;
  }

  private sourceView(file: TFile): MarkdownView | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active?.file?.path === file.path && active.getMode() === "source") return active;
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file?.path === file.path && view.getMode() === "source") return view;
    }
    return null;
  }

  private remember(start: number, inner: string[], document: string): void {
    this.source = inner.join("\n");
    this.hint = { start, end: start + 1 + inner.length };
    this.snapshot = document;
  }

  /** Serializes local gestures so one width/alignment change can't race another. */
  edit(mutate: (inner: string[]) => string[]): Promise<boolean> {
    const pending = this.queue.then(() => this.editCurrent(mutate)).catch(() => false);
    this.queue = pending;
    return pending;
  }

  apply(mutate: (inner: string[]) => string[]): void {
    this.edit(mutate).then((ok) => {
      if (!ok && this.active) new Notice(t("block.notEdited"));
    }).catch(() => undefined);
  }

  private async editCurrent(mutate: (inner: string[]) => string[]): Promise<boolean> {
    if (!this.active) return false;
    const file = this.app.vault.getAbstractFileByPath(this.ctx.sourcePath);
    if (!(file instanceof TFile)) return false;

    const view = this.sourceView(file);
    if (view) {
      const lines = normalized(view.editor.getValue()).split("\n");
      const range = locate(lines, this.lang, this.source, this.hint, this.snapshot);
      if (!range) return false;
      const next = mutate(lines.slice(range.start + 1, range.end));
      view.editor.replaceRange(
        next.length ? next.join("\n") + "\n" : "",
        { line: range.start + 1, ch: 0 },
        { line: range.end, ch: 0 },
      );
      lines.splice(range.start + 1, range.end - range.start - 1, ...next);
      this.remember(range.start, next, lines.join("\n"));
      return true;
    }

    let done: { range: Range; next: string[]; document: string } | undefined;
    await this.app.vault.process(file, (data) => {
      if (!this.active) return data;
      const eol = data.includes("\r\n") ? "\r\n" : "\n";
      const lines = normalized(data).split("\n");
      const range = locate(lines, this.lang, this.source, this.hint, this.snapshot);
      if (!range) return data;
      const next = mutate(lines.slice(range.start + 1, range.end));
      lines.splice(range.start + 1, range.end - range.start - 1, ...next);
      done = { range, next, document: lines.join("\n") };
      return lines.join(eol);
    });
    if (!done) return false;
    this.remember(done.range.start, done.next, done.document);
    return true;
  }
}
