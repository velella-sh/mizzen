import type { Page } from "../contracts/content.ts";
import type { RenderPool, RenderedPage } from "./parallel.ts";

/** Options of {@link RenderPoolRun}. */
export interface RenderPoolRunOptions {
  readonly pool: RenderPool;
  readonly docPages: readonly Page[];
  /** Doc pages already served from the per-page render cache, keyed by URL. */
  readonly cachedPages: ReadonlyMap<string, unknown>;
  /** Start rendering the uncached doc pages now, as the html output will ask for them. */
  readonly prefetch: boolean;
}

/**
 * Tracks one build's doc pages through a render pool and closes the pool as soon as every doc page has rendered or been
 * served from the cache and no direct render is in flight. Prefetched results stay memoized after the pool closes.
 */
export class RenderPoolRun {
  readonly #pool: RenderPool;
  readonly #docUrls: ReadonlySet<string>;
  readonly #settled = new Set<string>();
  readonly #prefetched = new Map<string, Promise<RenderedPage>>();
  #active = 0;
  #closing: Promise<void> | undefined;

  constructor(options: RenderPoolRunOptions) {
    this.#pool = options.pool;
    this.#docUrls = new Set(options.docPages.map((page) => page.url));
    for (const page of options.docPages) {
      if (options.cachedPages.has(page.url)) this.#settled.add(page.url);
    }
    if (options.prefetch) {
      for (const page of options.docPages) {
        if (options.cachedPages.has(page.url)) continue;
        const rendered = this.#pool.render(page);
        this.#prefetched.set(page.url, rendered);
        // A prefetched page nobody asks for reports nothing, but its settlement still lets the pool close early.
        void rendered.then(() => this.markSettled(page), () => this.markSettled(page));
      }
    }
    this.#maybeClose();
  }

  /** True once the pool has started closing. */
  get closing(): boolean {
    return this.#closing !== undefined;
  }

  /** The prefetched result for `url`, when one was started. */
  prefetched(url: string): Promise<RenderedPage> | undefined {
    return this.#prefetched.get(url);
  }

  /** Renders `page` directly through the pool, keeping the pool open until the result settles. */
  render(page: Page): Promise<RenderedPage> {
    this.#active += 1;
    return this.#pool.render(page).finally(() => {
      this.#active -= 1;
      this.#maybeClose();
    });
  }

  /** Records a rendered, lazily rendered, or cached page; closes the pool when every doc page has settled. */
  markSettled(page: Page): void {
    if (!this.#docUrls.has(page.url)) return;
    this.#settled.add(page.url);
    this.#maybeClose();
  }

  /** Releases the memoized prefetched results once every output has asked for its pages. */
  clear(): void {
    this.#prefetched.clear();
  }

  /** Closes the pool once; safe to call more than once. */
  close(): Promise<void> {
    if (this.#closing === undefined) this.#closing = this.#pool.close();
    return this.#closing;
  }

  #maybeClose(): void {
    if (this.#settled.size === this.#docUrls.size && this.#active === 0) void this.close();
  }
}
