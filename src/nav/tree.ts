import type { NavGroup, NavItem, NavLink, Pager, Trail } from "../contracts/nav.ts";

/** Everything the chrome needs for one page against one navigation list. */
export interface NavState {
  /** The leaf whose `url` equals the page URL, when the page is listed. */
  readonly current?: NavLink;
  /** The leaf whose `match` prefix covers the page URL, when the page is not listed. */
  readonly active?: NavLink;
  /** Ancestors from the root of the list to the current page or active section. */
  readonly trail: Trail;
  /** Previous and next leaves in reading order; empty when the page is not listed. */
  readonly pager: Pager;
}

function isGroup(item: NavItem): item is NavGroup {
  return "children" in item;
}

/** True when `url` is under `prefix`, observing path-segment boundaries. */
function under(url: string, prefix: string): boolean {
  if (!url.startsWith(prefix)) return false;
  if (prefix.endsWith("/")) return true;
  const boundary = url.charAt(prefix.length);
  return boundary === "" || boundary === "/";
}

/** The first leaf under `items`, in reading order. */
function firstLeaf(items: readonly NavItem[]): NavLink | undefined {
  for (const item of items) {
    if (isGroup(item)) {
      const found = firstLeaf(item.children);
      if (found !== undefined) return found;
    } else {
      return item;
    }
  }
  return undefined;
}

/** Previous and next among `order` for the leaf at `url`. */
function pagerFor(order: readonly NavLink[], url: string): Pager {
  const index = order.findIndex((leaf) => leaf.url === url);
  if (index < 0) return {};
  const prev = index > 0 ? order[index - 1] : undefined;
  const next = index < order.length - 1 ? order[index + 1] : undefined;
  return {
    ...(prev === undefined ? {} : { prev }),
    ...(next === undefined ? {} : { next }),
  };
}

/** One prepared navigation list: its leaves, their URLs and trails, and its `match` candidates. */
interface PreparedNav {
  readonly order: readonly NavLink[];
  readonly indexByUrl: ReadonlyMap<string, number>;
  /** Leaves with a `match` prefix, longest prefix first, then reading order, so a tie keeps the earlier leaf. */
  readonly matches: readonly { readonly leaf: NavLink; readonly index: number }[];
  readonly trails: readonly Trail[];
}

/** Walks the tree once, collecting reading order and each leaf's trail. */
function prepareNav(items: readonly NavItem[]): PreparedNav {
  const order: NavLink[] = [];
  const trails: Trail[] = [];
  const groups: { readonly title: string; readonly head: NavLink }[] = [];
  const walk = (list: readonly NavItem[]): void => {
    for (const item of list) {
      if (isGroup(item)) {
        const head = firstLeaf(item.children);
        if (head === undefined) continue;
        groups.push({ title: item.title, head });
        walk(item.children);
        groups.pop();
        continue;
      }
      order.push(item);
      trails.push([...groups.map(({ title, head }) => ({ title, url: item.match ?? head.url })), item]);
    }
  };
  walk(items);
  const indexByUrl = new Map<string, number>();
  for (const [index, leaf] of order.entries()) {
    if (!indexByUrl.has(leaf.url)) indexByUrl.set(leaf.url, index);
  }
  const matches = order
    .map((leaf, index) => ({ leaf, index }))
    .filter(({ leaf }) => leaf.match !== undefined)
    .sort((a, b) => (b.leaf.match?.length ?? 0) - (a.leaf.match?.length ?? 0) || a.index - b.index);
  return { order, indexByUrl, matches, trails };
}

/** One page's navigation state against a prepared list. */
function navStateOf(prepared: PreparedNav, url: string): NavState {
  const index = prepared.indexByUrl.get(url);
  const current = index === undefined ? undefined : prepared.order[index];
  let active: { readonly leaf: NavLink; readonly index: number } | undefined;
  if (current === undefined) {
    active = prepared.matches.find(({ leaf }) => leaf.match !== undefined && under(url, leaf.match));
  }
  const trailIndex = index ?? active?.index;
  return {
    ...(current === undefined ? {} : { current }),
    ...(active === undefined ? {} : { active: active.leaf }),
    trail: trailIndex === undefined ? [] : (prepared.trails[trailIndex] ?? []),
    pager: current === undefined ? {} : pagerFor(prepared.order, url),
  };
}

/**
 * From one navigation list and a page URL, compute the current page, the active
 * section (`match` prefix), the breadcrumb trail, and previous/next leaves.
 *
 * A page listed by exact `url` is `current` and not `active`. A page that only
 * falls under a `match` prefix marks that section `active` (large generated
 * sections stay one sidebar entry). The pager follows leaf reading order and is
 * empty when the page is not listed.
 */
export function navState(items: readonly NavItem[], url: string): NavState {
  return navStateOf(prepareNav(items), url);
}

/** Builds the reading order, trails, and `match` index once for a navigation list and resolves URLs through it. */
export function navLocator(items: readonly NavItem[]): (url: string) => NavState {
  const prepared = prepareNav(items);
  return (url) => navStateOf(prepared, url);
}
