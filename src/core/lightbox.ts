import { App, Modal, setIcon } from "obsidian";
import { t } from "../i18n";
import type { RemoteMedia } from "./remoteMedia";

export interface LightboxItem {
  src: string;
  alt: string;
  remote?: boolean;
}

/** Native Obsidian modal. It owns focus, image loads and its full lifecycle. */
class MediaViewer extends Modal {
  private index: number;
  private compare: number | null = null;
  private stage!: HTMLElement;
  private counter!: HTMLElement;
  private compareButton: HTMLButtonElement | null = null;
  private cleaned: Array<() => void> = [];
  private allowed = new Set<string>();
  private swipe: { x: number; y: number } | null = null;

  constructor(
    app: App,
    private readonly media: RemoteMedia,
    private readonly items: LightboxItem[],
    start: number,
    private readonly trigger: HTMLElement | null,
  ) {
    super(app);
    this.index = Math.max(0, Math.min(start, items.length - 1));
    // Opening an already visible thumbnail is a deliberate request for this one picture.
    if (items[this.index]?.remote) this.allowed.add(items[this.index].src);
  }

  onOpen(): void {
    this.modalEl.addClass("me-viewer-modal");
    this.titleEl.setText(t("lightbox.title"));
    const root = this.contentEl;
    root.addClass("me-lightbox");
    this.stage = root.createDiv({ cls: "me-lightbox-stage" });
    const bar = root.createDiv({ cls: "me-lightbox-bar" });
    const close = this.button(bar, "x", t("lightbox.close"), () => this.close());
    if (this.items.length > 1) {
      this.button(bar, "chevron-left", t("lightbox.prev"), () => this.move(-1));
      this.button(bar, "chevron-right", t("lightbox.next"), () => this.move(1));
      this.compareButton = bar.createEl("button", { text: t("lightbox.compare"), attr: { type: "button", "aria-pressed": "false" } });
      this.compareButton.addEventListener("click", () => {
        this.compare = this.compare === null ? this.index : null;
        if (this.compare !== null) this.move(1);
        else this.draw();
      });
    }
    this.counter = bar.createSpan({ cls: "me-lightbox-caption", attr: { role: "status" } });
    this.modalEl.addEventListener("keydown", this.keys);
    this.stage.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "touch" && !(event.target as Element).closest("button")) this.swipe = { x: event.clientX, y: event.clientY };
    });
    this.stage.addEventListener("pointerup", (event) => {
      if (!this.swipe) return;
      const dx = event.clientX - this.swipe.x;
      const dy = event.clientY - this.swipe.y;
      this.swipe = null;
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.35) this.move(dx > 0 ? -1 : 1);
    });
    this.stage.addEventListener("pointercancel", () => { this.swipe = null; });
    this.draw();
    close.focus();
  }

  onClose(): void {
    this.modalEl.removeEventListener("keydown", this.keys);
    this.clearSources();
    this.contentEl.empty();
    if (this.trigger?.isConnected) this.trigger.focus({ preventScroll: true });
  }

  private keys = (event: KeyboardEvent): void => {
    if (event.key === "Escape") this.close();
    else if (event.key === "ArrowLeft") this.move(-1);
    else if (event.key === "ArrowRight") this.move(1);
    else if (event.key === "Tab") {
      const controls = Array.from(this.modalEl.querySelectorAll<HTMLElement>("button, [tabindex='0']"))
        .filter((control) => !control.closest("[hidden]") && !control.matches("button:disabled"));
      if (!controls.length) return;
      const current = this.modalEl.ownerDocument.activeElement;
      const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
      if (current !== edge && this.modalEl.contains(current)) return;
      (event.shiftKey ? controls[controls.length - 1] : controls[0]).focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  private button(parent: HTMLElement, icon: string, name: string, handler: () => void): HTMLButtonElement {
    const button = parent.createEl("button", { cls: "me-viewer-btn", attr: { type: "button", "aria-label": name, title: name } });
    setIcon(button, icon);
    button.addEventListener("click", handler);
    return button;
  }

  private clearSources(): void {
    for (const clean of this.cleaned.splice(0)) clean();
  }

  private move(step: number): void {
    if (this.items.length < 2) return;
    this.index = (this.index + step + this.items.length) % this.items.length;
    if (this.compare === this.index) this.index = (this.index + step + this.items.length) % this.items.length;
    this.draw();
  }

  private draw(): void {
    this.clearSources();
    this.stage.empty();
    this.stage.toggleClass("is-comparing", this.compare !== null);
    this.compareButton?.setText(this.compare !== null ? t("lightbox.single") : t("lightbox.compare"));
    this.compareButton?.setAttr("aria-pressed", String(this.compare !== null));
    if (this.compare !== null) this.picture(this.items[this.compare], t("lightbox.first", { name: this.items[this.compare].alt }));
    const current = this.items[this.index];
    this.picture(current, this.compare !== null ? t("lightbox.second", { name: current.alt }) : current.alt);
    this.counter.setText(this.items.length > 1 ? `${this.index + 1} / ${this.items.length}` : "");
  }

  private picture(item: LightboxItem, caption: string): void {
    const figure = this.stage.createEl("figure", { cls: "me-viewer-figure" });
    const frame = figure.createDiv({ cls: "me-viewer-frame" });
    figure.createEl("figcaption", { text: caption });
    const load = () => {
      if (item.remote) this.allowed.add(item.src);
      const image = frame.createEl("img", { cls: "me-lightbox-img", attr: { alt: item.alt, decoding: "async", draggable: "false" } });
      image.addEventListener("error", () => {
        image.remove();
        frame.createDiv({ cls: "me-empty", text: t("media.loadError", { name: item.alt }) });
      }, { once: true });
      image.src = item.src;
    };
    if (!item.remote) load();
    else {
      const clear = this.media.mount(frame, item.src, load, {
        once: this.allowed.has(item.src),
        onRevoke: () => frame.querySelector("img")?.remove(),
      });
      this.cleaned.push(clear);
    }
  }
}

/** Returns a close function for destruction of the source widget. */
export function openLightbox(app: App, media: RemoteMedia, items: LightboxItem[], start = 0, trigger: HTMLElement | null = null): () => void {
  if (!items.length) return () => undefined;
  const viewer = new MediaViewer(app, media, items, start, trigger);
  viewer.open();
  return () => viewer.close();
}
