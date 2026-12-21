import type { DriveItem } from "./graph";

type Crumb = { id: string; name: string };
/** A folder anywhere under the link; `crumbs` go from the link's folder to this one. */
export type FolderHit = { item: DriveItem; crumbs: Crumb[] };
export type Tree = { hits: FolderHit[]; done: boolean; error: unknown; run(onChange: () => void): Promise<void> };

// Case and accents don't count: "uber" finds "Über", also when the name stores the umlaut decomposed.
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Every word of `query` appears in `name`. */
export function matches(name: string, query: string): boolean {
  const n = fold(name);
  return fold(query).split(/\s+/).filter(Boolean).every((w) => n.includes(w));
}

export function filterHits(hits: FolderHit[], query: string, limit = 200): { shown: FolderHit[]; total: number } {
  const all = hits
    .filter((h) => matches(h.item.name, query))
    .sort((a, b) => a.item.name.localeCompare(b.item.name, undefined, { numeric: true }));
  return { shown: all.slice(0, limit), total: all.length };
}

const IN_FLIGHT = 4;

/** All folders under `root`, listed breadth-first. A failed folder waits for the next `run`, which resumes only what is missing. */
export function createTree(list: (id: string) => Promise<DriveItem[]>, root: Crumb): Tree {
  const pending: Crumb[][] = [[root]];
  let running: Promise<void> | null = null;
  const tree: Tree = {
    hits: [],
    done: false,
    error: undefined,
    run(onChange) {
      if (running) return running;
      tree.error = undefined;
      running = new Promise((resolve) => {
        let active = 0;
        const failed: Crumb[][] = [];
        const pump = () => {
          while (active < IN_FLIGHT && pending.length) {
            const crumbs = pending.shift()!;
            active++;
            list(crumbs[crumbs.length - 1].id)
              .then(
                (children) => {
                  for (const c of children.filter((i) => i.folder)) {
                    const path = [...crumbs, { id: c.id, name: c.name }];
                    tree.hits.push({ item: c, crumbs: path });
                    pending.push(path);
                  }
                },
                (e) => {
                  tree.error = e;
                  failed.push(crumbs);
                },
              )
              .finally(() => {
                active--;
                pump();
                onChange();
              });
          }
          if (!active) {
            pending.push(...failed);
            tree.done = !pending.length;
            running = null;
            resolve();
          }
        };
        pump();
      });
      return running;
    },
  };
  return tree;
}
