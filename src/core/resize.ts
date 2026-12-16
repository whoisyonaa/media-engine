import { Menu, setIcon } from "obsidian";
import { t } from "../i18n";
import type { BlockRef } from "./blockEditor";
import { clamp, setOption } from "./media";
import type { Align, CommonSettings } from "../settings";

/** "400" -> "400px", "50%" stays, anything odd -> fallback. */
export function cssWidth(value: string | undefined, fallback: string): string {
  const v = (value ?? "").trim();
  if (!v) return fallback;
  if (/^\d+(\.\d+)?$/.test(v)) return `${v}px`;
  if (/^\d+(\.\d+)?(px|%|em|rem|vw)$/.test(v)) return v;
  return fallback;
}

export function parseAlign(value: string | undefined, fallback: Align): Align {
  const v = (value ?? "").trim().toLowerCase();
  return v === "left" || v === "center" || v === "right" ? v : fallback;
}

/** Saves one option, with clear feedback on a stale rendered block. */
export function persistToBlock(block: BlockRef): (key: "width" | "align", value: string | null) => void {
  return (key, value) => block.apply((inner) => setOption(inner, key, value));
}

/** Isolates native button styling without giving up its keyboard semantics. */
export function iconButton(parent: HTMLElement, cls: string, icon: string, label: string, onClick: () => void): HTMLButtonElement {
  const el = parent.createEl("button", { cls: `me-icon-btn ${cls}`, attr: { type: "button", "aria-label": label, title: label } });
  setIcon(el, icon);
  el.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  el.addEventListener("pointerdown", (event) => event.stopPropagation());
  return el;
}

const liveFrames = new WeakMap<HTMLElement, number>();

/** Mark only this Live Preview block, not unrelated embedded content. */
function markLiveFrame(wrapper: HTMLElement): () => void {
  const win = wrapper.ownerDocument.defaultView;
  let frame: HTMLElement | null = null;
  const attach = () => {
    frame = wrapper.closest<HTMLElement>(".markdown-source-view.mod-cm6 .cm-embed-block");
    if (!frame) return;
    liveFrames.set(frame, (liveFrames.get(frame) ?? 0) + 1);
    frame.addClass("me-live-media");
  };
  attach();
  // Markdown processors may initially receive a detached rendering surface.
  const pending = frame ? undefined : win?.requestAnimationFrame(attach);
  return () => {
    if (pending !== undefined) win?.cancelAnimationFrame(pending);
    if (!frame) return;
    const users = liveFrames.get(frame) ?? 0;
    if (users > 1) liveFrames.set(frame, users - 1);
    else {
      liveFrames.delete(frame);
      frame.removeClass("me-live-media");
    }
  };
}

export interface ResizableOptions {
  wrapper: HTMLElement;
  common: CommonSettings;
  width: string;
  align: Align;
  minWidth?: number;
  /** Writes a changed width or alignment back to where it is stored. `null` means "back to default". */
  persist: (key: "width" | "align", value: string | null) => void;
  /** Extra right-click menu entries of the module. */
  menu?: (menu: Menu) => void;
  /** Extra buttons for the hover toolbar, placed before the alignment buttons. */
  toolbar?: (bar: HTMLElement) => void;
  /** Replaces the default "reset size and alignment" action. */
  reset?: () => void;
  /** Called while the size changes, so the module can react (e.g. recompute columns). */
  onResize?: () => void;
  /** Show the corner drag handle. Default: true. */
  handle?: boolean;
}

/**
 * Gives a block what Image Converter gives an image: a corner handle, Alt + wheel scaling,
 * a right-click menu with presets, and a hover toolbar with alignment buttons.
 */
export function makeResizable(o: ResizableOptions): () => void {
  const { wrapper } = o;
  const min = o.minWidth ?? 120;
  const win = wrapper.ownerDocument.defaultView;
  let width = o.width;
  let align = o.align;

  wrapper.addClass("me-block");
  const unmarkLiveFrame = markLiveFrame(wrapper);
  wrapper.dataset.align = align;
  wrapper.style.width = width;
  // Stops Live Preview from switching the block to source mode on every click.
  wrapper.addEventListener("mousedown", (event) => event.stopPropagation());

  const maxWidth = () => wrapper.parentElement?.clientWidth || wrapper.getBoundingClientRect().width;
  const toValue = (px: number) => (px >= maxWidth() - 2 ? "100%" : `${Math.round(px)}px`);

  const apply = (value: string) => {
    width = value;
    wrapper.style.width = value;
    o.onResize?.();
  };
  const setWidth = (value: string) => {
    apply(value);
    o.persist("width", value);
  };

  // ---- hover toolbar: alignment + more
  const bar = wrapper.createDiv({ cls: "me-toolbar", attr: { role: "group", "aria-label": t("block.options") } });
  o.toolbar?.(bar);
  const alignButtons = new Map<Align, HTMLElement>();
  const setAlign = (value: Align) => {
    align = value;
    wrapper.dataset.align = value;
    alignButtons.forEach((button, key) => {
      button.toggleClass("is-active", key === value);
      button.setAttr("aria-pressed", String(key === value));
    });
    o.persist("align", value);
  };
  const aligns: [Align, string, string][] = [
    ["left", "align-left", t("menu.alignLeft")],
    ["center", "align-center", t("menu.alignCenter")],
    ["right", "align-right", t("menu.alignRight")],
  ];
  for (const [value, icon, label] of aligns) {
    const button = iconButton(bar, "me-toolbar-btn", icon, label, () => setAlign(value));
    button.toggleClass("is-active", align === value);
    button.setAttr("aria-pressed", String(align === value));
    alignButtons.set(value, button);
  }

  const buildMenu = (): Menu => {
    const menu = new Menu();
    for (const percent of [25, 50, 75, 100]) {
      menu.addItem((item) =>
        item
          .setTitle(t("menu.width", { n: percent }))
          .setIcon("move-horizontal")
          .setChecked(width === `${percent}%`)
          .onClick(() => setWidth(`${percent}%`)),
      );
    }
    menu.addSeparator();
    for (const [value, icon, label] of aligns) {
      menu.addItem((item) =>
        item
          .setTitle(label)
          .setIcon(icon)
          .setChecked(align === value)
          .onClick(() => setAlign(value)),
      );
    }
    if (o.menu) {
      menu.addSeparator();
      o.menu(menu);
    }
    menu.addSeparator();
    menu.addItem((item) =>
      item
        .setTitle(t("menu.reset"))
        .setIcon("rotate-ccw")
        .onClick(() => {
          if (o.reset) o.reset();
          else {
            o.persist("width", null);
            o.persist("align", null);
          }
        }),
    );
    return menu;
  };

  const more = iconButton(bar, "me-toolbar-btn", "more-horizontal", t("block.more"), () => {
    const rect = more.getBoundingClientRect();
    buildMenu().showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  });

  wrapper.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    buildMenu().showAtMouseEvent(event);
  });

  // ---- corner drag handle
  if (o.handle !== false) {
    const handle = wrapper.createEl("button", { cls: "me-handle", attr: { type: "button", "aria-label": t("block.drag"), title: t("block.drag") } });
    handle.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const delta = (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 24 : 8);
      setWidth(toValue(clamp(wrapper.getBoundingClientRect().width + delta, min, maxWidth())));
    });
    handle.addEventListener("click", (event) => {
      if (event.detail !== 0) return;
      const bounds = handle.getBoundingClientRect();
      buildMenu().showAtPosition({ x: bounds.left, y: bounds.bottom });
    });
    handle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      handle.setPointerCapture(event.pointerId);
      const startX = event.clientX;
      const startWidth = wrapper.getBoundingClientRect().width;
      const limit = maxWidth();
      // A centred block grows on both sides, so the handle needs to move at half speed.
      const factor = (align === "center" ? 2 : 1) * (align === "right" ? -1 : 1);
      let current = startWidth;

      const move = (e: PointerEvent) => {
        current = clamp(startWidth + (e.clientX - startX) * factor, min, limit);
        wrapper.style.width = `${current}px`;
        o.onResize?.();
      };
      const up = (e: PointerEvent) => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", up);
        handle.removeEventListener("pointercancel", up);
        if (e.type === "pointerup") setWidth(toValue(current));
        else apply(width);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", up);
      handle.addEventListener("pointercancel", up);
    });
  }

  // ---- Alt + wheel
  let timer = 0;
  wrapper.addEventListener(
    "wheel",
    (event) => {
      if (!o.common.wheelResize || !event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      const step = (event.deltaY || event.deltaX) < 0 ? 1.06 : 1 / 1.06;
      const next = clamp(wrapper.getBoundingClientRect().width * step, min, maxWidth());
      wrapper.style.width = `${next}px`;
      o.onResize?.();
      win?.clearTimeout(timer);
      timer = win?.setTimeout(() => { if (wrapper.isConnected) setWidth(toValue(next)); }, 300) ?? 0;
    },
    { passive: false },
  );
  return () => {
    win?.clearTimeout(timer);
    unmarkLiveFrame();
  };
}
