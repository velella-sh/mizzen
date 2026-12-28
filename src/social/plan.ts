import { resolve } from "node:path";
import type { Page, Site } from "../contracts/content.ts";
import type { Diagnostic } from "../contracts/diagnostic.ts";
import type { OutputBuild } from "../contracts/output.ts";
import { socialImageFile } from "./image-path.ts";
import { loadTemplate, templateNameFor, themeDefaultTemplate, themeTemplatesOf, type SocialTemplate } from "./template.ts";

/** One page whose image the output can draw: its template loaded, with its file and values source. */
export interface SocialImageJob {
  readonly page: Page;
  readonly file: string;
  readonly template: SocialTemplate;
}

/**
 * What both the head planning and the social-images output need from one pass over the pages: the planned URLs,
 * the diagnostics in the order the output reports them, and the jobs with their loaded templates.
 */
export interface SocialPlan {
  readonly urls: ReadonlySet<string>;
  readonly diagnostics: readonly Diagnostic[];
  readonly jobs: readonly SocialImageJob[];
  readonly templates: ReadonlyMap<string, SocialTemplate>;
}

type ThemeBuild = Pick<OutputBuild, "themeRoot" | "themeSocial">;

interface CachedPlan {
  readonly key: string;
  readonly plan: Promise<SocialPlan>;
}

/** One plan per site build; the site model is one object per build, so a new build never sees an old plan. */
const plans = new WeakMap<Site, CachedPlan>();

function planKey(root: string, themeBuild: ThemeBuild): string {
  const theme = themeTemplatesOf(themeBuild);
  if (theme === undefined) return root;
  const tokens = Object.keys(theme.tokens)
    .sort()
    .map((name) => [name, theme.tokens[name]]);
  return `${root}\0${theme.root}\0${theme.folder}\0${JSON.stringify(tokens)}`;
}

async function buildPlan(site: Site, root: string, themeBuild: ThemeBuild): Promise<SocialPlan> {
  const urls = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  const jobs: SocialImageJob[] = [];
  const templates = new Map<string, SocialTemplate>();
  if (site.config.social === undefined) return { urls, diagnostics, jobs, templates };
  const sourceDir = resolve(root, site.config.source);
  const theme = themeTemplatesOf(themeBuild);
  const fallback = await themeDefaultTemplate(theme);
  const loaded = new Map<string, SocialTemplate | undefined>();
  for (const page of site.pages) {
    const choice = templateNameFor(site.config, page, fallback);
    if (choice.invalid !== undefined) {
      diagnostics.push({
        id: "social.template-invalid",
        severity: "error",
        message: choice.invalid,
        pos: page.source,
        help: "Name a template that is a file in `_templates/social/`, or set `social: false` to draw no image.",
      });
      continue;
    }
    const file = socialImageFile(site, page, fallback);
    if (choice.name === undefined || file === undefined) continue;
    let template = loaded.get(choice.name);
    if (!loaded.has(choice.name)) {
      const result = await loadTemplate(root, sourceDir, choice.name, theme);
      if (result.ok) {
        template = result.template;
        templates.set(choice.name, result.template);
      } else {
        diagnostics.push(...result.diagnostics);
      }
      loaded.set(choice.name, template);
    }
    if (template !== undefined) {
      jobs.push({ page, file, template });
      urls.add(page.url);
    }
  }
  return { urls, diagnostics, jobs, templates };
}

/**
 * The plan for one site build, computed once and shared between {@link plannedSocialImages} and the
 * `social-images` output. The cache is keyed to the site object and to the root and theme build it was made for.
 */
export function socialPlan(site: Site, root: string, themeBuild: ThemeBuild = {}): Promise<SocialPlan> {
  const key = planKey(root, themeBuild);
  const cached = plans.get(site);
  if (cached !== undefined && cached.key === key) return cached.plan;
  const plan = buildPlan(site, root, themeBuild);
  const entry = { key, plan };
  plans.set(site, entry);
  void plan.catch(() => {
    if (plans.get(site) === entry) plans.delete(site);
  });
  return plan;
}

/**
 * The URLs of the pages whose generated social image the `social-images` output will write, so a page's head names an
 * image only when its file exists. A page is in the set when the output is on, the site has `social`, the page is not
 * opted out and names no image of its own, and its template loads. It reads the templates and reports nothing: the
 * output itself reports a template that is missing or invalid.
 *
 * @param site The site model.
 * @param root Absolute site root.
 * @param themeBuild The theme root and social hook result, when the theme has one.
 */
export async function plannedSocialImages(site: Site, root: string, themeBuild: ThemeBuild = {}): Promise<ReadonlySet<string>> {
  if (site.config.social === undefined || site.config.outputs["social-images"] === false) return new Set<string>();
  const plan = await socialPlan(site, root, themeBuild);
  return new Set(plan.urls);
}
