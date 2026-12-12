import { setIcon } from "obsidian";
import { t } from "../i18n";

export interface LightboxItem {
  src: string;
  alt: string;
}

/** A simple full-screen viewer: arrows, Esc, or a click outside the picture to close. */
export function openLightbox(doc: Document, items: LightboxItem[], start = 0): void {
  if (!items.length) return;
  let index = Math.min(Math.max(start, 0), items.length - 1);

  const overlay = doc.body.createDiv({ cls: "me-lightbox" });
  const stage = overlay.createDiv({ cls: "me-lightbox-stage" });
  const img = stage.createEl("img", { cls: "me-lightbox-img", attr: { draggable: "false" } });
  const caption = overlay.createDiv({ cls: "me-lightbox-caption" });

  const button = (cls: string, icon: string, label: string, onClick: () => void) => {
    const el = overlay.createDiv({ cls: `me-lightbox-btn ${cls}`, attr: { role: "button", tabindex: "0", "aria-label": label } });
    setIcon(el, icon);
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick();
    });
    return el;
  };

  const show = () => {
    const item = items[index];
    img.src = item.src;
    img.alt = item.alt;
    const counter = items.length > 1 ? `${index + 1} / ${items.length}` : "";
    caption.setText([counter, item.alt].filter(Boolean).join(" · "));
  };
  const go = (step: number) => {
    index = (index + step + items.length) % items.length;
    show();
  };
  const shut = () => {
    doc.removeEventListener("keydown", onKey, true);
    overlay.remove();
  };
  function onKey(event: KeyboardEvent): void {
    if (event.key === "Escape") shut();
    else if (event.key === "ArrowLeft") go(-1);
    else if (event.key === "ArrowRight") go(1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  button("is-close", "x", t("lightbox.close"), shut);
  if (items.length > 1) {
    button("is-prev", "chevron-left", t("lightbox.prev"), () => go(-1));
    button("is-next", "chevron-right", t("lightbox.next"), () => go(1));
  }
  // A click on the empty area around the picture closes the viewer.
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay || event.target === stage) shut();
  });
  doc.addEventListener("keydown", onKey, true);
  show();
}
