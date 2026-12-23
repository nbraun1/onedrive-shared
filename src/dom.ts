// Small DOM builder: names always go through textContent, never innerHTML.
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & Record<string, unknown> = {},
  ...children: (Node | string | false | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("aria-") || k === "role") el.setAttribute(k, String(v));
    else (el as unknown as Record<string, unknown>)[k] = v;
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

/** A 24×24 icon drawn from one SVG path: unlike symbols such as ⏸, the iPhone doesn't turn it into an emoji. */
export function icon(path: string): SVGSVGElement {
  const make = <K extends "svg" | "path">(tag: K) => document.createElementNS("http://www.w3.org/2000/svg", tag);
  const svg = make("svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const shape = make("path");
  shape.setAttribute("d", path);
  svg.append(shape);
  return svg;
}

export function dialog(...children: Node[]): HTMLDialogElement {
  const d = h("dialog", {}, ...children);
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}
