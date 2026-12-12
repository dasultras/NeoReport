import path from "node:path";
import { Config } from "@remotion/cli/config";

const src = path.resolve("src");

function resolveRemocnImports<T extends { resolve?: { alias?: unknown } }>(config: T): T {
  const aliases = config.resolve?.alias;
  const alias = Array.isArray(aliases)
    ? [...aliases, { name: "@", alias: src }]
    : {
        ...(typeof aliases === "object" && aliases !== null ? aliases : {}),
        "@": src,
      };

  return { ...config, resolve: { ...config.resolve, alias } };
}

Config.overrideBundlerConfig(resolveRemocnImports);
Config.overrideWebpackConfig(resolveRemocnImports);
