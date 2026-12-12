import { App, MarkdownPostProcessorContext, MarkdownView, TFile } from "obsidian";

interface Range {
  /** Line index of the opening fence. */
  start: number;
  /** Line index of the closing fence. */
  end: number;
}

function openingFence(line: string, lang: string): string | null {
  const match = line.match(/^\s*(`{3,}|~{3,})\s*([\w-]+)/);
  return match && match[2].toLowerCase() === lang ? match[1] : null;
}

/**
 * Finds the code block a rendered widget came from. It trusts the position reported by
 * Obsidian first and falls back to searching for a block with identical content.
 */
export function locate(lines: string[], lang: string, source: string, hint: Range | null): Range | null {
  const want = source.replace(/\r/g, "").trim();

  const check = (start: number): Range | null => {
    const fence = openingFence(lines[start] ?? "", lang);
    if (!fence) return null;
    const closing = new RegExp(`^${fence[0]}{${fence.length},}$`);
    let end = -1;
    for (let i = start + 1; i < lines.length; i++) {
      if (closing.test(lines[i].trim())) {
        end = i;
        break;
      }
    }
    if (end < 0) return null;
    const inner = lines.slice(start + 1, end).join("\n").replace(/\r/g, "").trim();
    return inner === want ? { start, end } : null;
  };

  if (hint) {
    const found = check(hint.start);
    if (found) return found;
  }
  for (let i = 0; i < lines.length; i++) {
    const found = check(i);
    if (found) return found;
  }
  return null;
}

/** A handle to one rendered code block that can rewrite its own source. */
export class BlockRef {
  private hint: Range | null = null;

  constructor(
    private readonly app: App,
    private readonly ctx: MarkdownPostProcessorContext,
    private readonly el: HTMLElement,
    readonly lang: string,
    private source: string,
  ) {}

  private readHint(): Range | null {
    const info = this.ctx.getSectionInfo(this.el);
    return info ? { start: info.lineStart, end: info.lineEnd } : null;
  }

  private sourceView(file: TFile): MarkdownView | null {
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file?.path === file.path && view.getMode() === "source") return view;
    }
    return null;
  }

  private remember(start: number, inner: string[]): void {
    this.source = inner.join("\n");
    this.hint = { start, end: start + 1 + inner.length };
  }

  /** Lets the caller change the lines between the fences. Returns false if the block could not be found. */
  async edit(mutate: (inner: string[]) => string[]): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(this.ctx.sourcePath);
    if (!(file instanceof TFile)) return false;
    const hint = this.hint ?? this.readHint();

    const view = this.sourceView(file);
    if (view) {
      // The note is open in the editor: edit it there so unsaved text is never lost.
      const lines = view.editor.getValue().split("\n");
      const range = locate(lines, this.lang, this.source, hint);
      if (!range) return false;
      const next = mutate(lines.slice(range.start + 1, range.end));
      view.editor.replaceRange(
        next.map((line) => `${line}\n`).join(""),
        { line: range.start + 1, ch: 0 },
        { line: range.end, ch: 0 },
      );
      this.remember(range.start, next);
      return true;
    }

    const done: { start?: number; next?: string[] } = {};
    await this.app.vault.process(file, (data) => {
      const eol = data.includes("\r\n") ? "\r\n" : "\n";
      const lines = data.split(/\r?\n/);
      const range = locate(lines, this.lang, this.source, hint);
      if (!range) return data;
      const next = mutate(lines.slice(range.start + 1, range.end));
      lines.splice(range.start + 1, range.end - range.start - 1, ...next);
      done.start = range.start;
      done.next = next;
      return lines.join(eol);
    });
    if (done.start === undefined || !done.next) return false;
    this.remember(done.start, done.next);
    return true;
  }
}
