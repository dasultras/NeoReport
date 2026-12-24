import { templateRepository } from "@neoreport/shared/db/schema";
import { parseEnv, type TemplateSource } from "@neoreport/shared/env";
import { database } from "./db";
import { reconcilePublished } from "./reviews";
import { localGroupKeys, permitted } from "./template-access";
import { type TemplateRepo, loadTemplateRepo, templateRepos, templatesDir } from "./templates";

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
  const repo = await loadTemplateRepo(source, templatesDir, await localGroupKeys(database));
  await reconcilePublished(database, repo);
  return repo;
}

export async function configuredSources() {
  const sources = new Map((await database.select().from(templateRepository)).map((source) => [source.id, source]));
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
    templates: repo ? templateCatalog(repo, groups) : [],
  };
}
