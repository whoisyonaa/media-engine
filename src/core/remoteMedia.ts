import { t } from "../i18n";
import { parseWebUrl } from "./media";

export type RemoteMediaRule = "ask" | "local" | "allow";
export interface RemoteMediaSettings {
  rule: RemoteMediaRule;
  trustedHosts: string;
}

interface MountOptions {
  compact?: boolean;
  once?: boolean;
  onRevoke?: () => void;
}

export function trustedHost(raw: string, host: string): boolean {
  const target = host.toLowerCase();
  return raw.split(/[\s,;]+/).some((entry) => {
    if (!entry || /[/*@?#:]/.test(entry)) return false;
    return parseWebUrl("https://" + entry)?.hostname === target;
  });
}

/** A release valve shared by all media modules: no source assignment before this permits it. */
export class RemoteMedia {
  private mounts = new Set<{ refresh: () => void; remove: () => void }>();

  constructor(private readonly settings: () => RemoteMediaSettings) {}

  mount(container: HTMLElement, url: string, load: () => void, options: MountOptions = {}): () => void {
    const target = parseWebUrl(url);
    if (!target) return () => undefined;

    let displayed = false;
    let loaded = false;
    let allowedOnce = options.once === true;
    const gate = container.createDiv({ cls: options.compact ? "me-remote-gate is-compact" : "me-remote-gate" });
    const revoke = () => {
      if (!loaded) return;
      loaded = false;
      options.onRevoke?.();
    };
    const refresh = () => {
      const { rule, trustedHosts } = this.settings();
      if (rule === "local") allowedOnce = false;
      const permit = rule !== "local" && (allowedOnce || rule === "allow" || trustedHost(trustedHosts, target.hostname));
      gate.hidden = permit;
      if (!permit) revoke();
      if (permit) {
        if (!loaded) {
          loaded = true;
          load();
        }
        displayed = false;
        return;
      }
      if (displayed && gate.dataset.rule === rule) return;
      displayed = true;
      gate.dataset.rule = rule;
      gate.empty();
      gate.createDiv({ cls: "me-remote-host", text: target.hostname });
      if (rule === "local") gate.createDiv({ cls: "me-remote-reason", text: t("remote.off") });
      else {
        const button = gate.createEl("button", { text: t("remote.show"), attr: { type: "button", "aria-label": t("remote.showSite", { host: target.hostname }) } });
        button.addEventListener("click", () => {
          allowedOnce = true;
          refresh();
          // The just-activated button is hidden. Move focus only after an explicit action.
          const next = Array.from(container.querySelectorAll<HTMLElement>("button, video, iframe, [tabindex='0']")).find((el) => !gate.contains(el));
          if (next && next !== button && next.isConnected) next.focus({ preventScroll: true });
        });
      }
    };
    const handle = {
      refresh,
      remove: () => {
        this.mounts.delete(handle);
        revoke();
        gate.remove();
      },
    };
    this.mounts.add(handle);
    refresh();
    return handle.remove;
  }

  refresh(): void {
    for (const mount of Array.from(this.mounts)) mount.refresh();
  }

  clear(): void {
    for (const mount of Array.from(this.mounts)) mount.remove();
  }
}
