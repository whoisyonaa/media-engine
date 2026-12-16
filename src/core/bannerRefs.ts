/**
 * Keep the existing spelling for an unchanged banner. Only use this after its
 * file identity has been positively matched to a vault rename.
 */
export function retargetBannerRef(raw: string, nextPath: string): string {
  const wiki = raw.match(/^(!?\[\[)[^#|\]]+((?:[#|][^\]]*)?\]\])$/);
  if (wiki && !/[\r\n#|\]]/.test(nextPath)) return wiki[1] + nextPath + wiki[2];

  const markdown = raw.match(/^(!?\[[^\]]*\]\(\s*)(<[^>]+>|[^)\s]+)((?:\s+"[^"]*")?\s*\))$/);
  const encoded = nextPath.split("/").map((part) => encodeURIComponent(part).replace(/[!'()*]/g, (ch) =>
    "%" + ch.charCodeAt(0).toString(16).toUpperCase(),
  )).join("/");
  if (markdown) {
    const oldTarget = markdown[2].replace(/^<|>$/g, "");
    const tail = oldTarget.includes("#") ? oldTarget.slice(oldTarget.indexOf("#")) : "";
    const target = encoded + tail;
    return markdown[1] + (markdown[2][0] === "<" ? "<" + target + ">" : target) + markdown[3];
  }
  if (!/[\r\n#|\]]/.test(nextPath)) return "[[" + nextPath + "]]";
  return "[](<" + encoded + ">)";
}
