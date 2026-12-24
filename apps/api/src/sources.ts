import type { AppDatabase } from "@neoreport/shared/db";
import { templateRepository } from "@neoreport/shared/db/schema";
import { parseEnv, type TemplateSource } from "@neoreport/shared/env";
import { database } from "./db";
import { errorMessage } from "./errors";
import { reconcilePublished } from "./reviews";
import { localGroupKeys, permitted } from "./template-access";
import { type TemplateRepo, isLoading, loadErrors, loadTemplateRepo, templateRepos, templatesDir } from "./templates";

const env = parseEnv(process.env);

export function templateCatalog(repo: TemplateRepo, groups: ReadonlySet<string>) {
  return [...repo.templates.values()]
    .filter((template) => permitted(repo, template.path, groups, "use", "catalog"))
    .map(({ id, title, description }) => ({
      templateRepoId: repo.source.id,
      repositoryName: repo.source.name,
      id,
      title,
      description,
    }))
    .toSorted((a, b) => a.title.localeCompare(b.title, "de"));
}

export async function syncSource(source: TemplateSource) {
  try {
    const repo = await loadTemplateRepo(source, templatesDir, await localGroupKeys(database));
    await reconcilePublished(database, repo);
    return repo;
  } catch (error) {
    console.error(`Template repository ${source.id} failed to synchronize: ${errorMessage(error)}`);
    throw error;
  }
}

export async function loadMissingSources() {
  const missing = [...(await configuredSources(database)).values()].filter(
    ({ id }) => !templateRepos.has(id) && !isLoading(id),
  );
  await Promise.allSettled(
    missing.map(async (source) => {
      const repo = await syncSource(source);
      console.log(`Templates ${source.id} at ${repo.commitSha}`);
    }),
  );
}

export async function configuredSources(db: Pick<AppDatabase, "select">) {
  const sources = new Map((await db.select().from(templateRepository)).map((source) => [source.id, source]));
  for (const source of env.TEMPLATE_REPOSITORIES) sources.set(source.id, source);
  return sources;
}

export function templateAdminStatus(source: TemplateSource, groups: ReadonlySet<string>) {
  const { id, name, branch } = source;
  const locked = env.TEMPLATE_REPOSITORIES.some((item) => item.id === id);
  const repo = templateRepos.get(id);
  return {
    id,
    name,
    branch,
    locked,
    url: locked ? undefined : source.url,
    commitSha: repo?.commitSha,
    loadedAt: repo?.loadedAt,
    typstVersion: repo?.typstVersion,
    error: repo ? undefined : loadErrors.get(id),
    templates: repo ? templateCatalog(repo, groups) : [],
  };
}
