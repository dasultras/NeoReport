import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

const RANDOM_RE = /<random:(base64|hex):([1-9][0-9]*)>/g;
const REQUIRED_RE = /<required:([A-Za-z_][A-Za-z0-9_]*)>/;
const ANY_PLACEHOLDER_RE = /<(?:random|required):/;
const UNSUPPORTED = "unsupported placeholder in .env.example (use <random:base64|hex:N> or <required:NAME>)";

export const USAGE = "usage: bun run init-env [-- [-o|--output PATH] [-f|--force]]";

export type RenderOptions = {
  env?: Record<string, string | undefined>;
  promptRequired?: (name: string) => Promise<string>;
  onRequiredSet?: (name: string, length: number) => void;
};

export function generateRandom(kind: "base64" | "hex", bytes: number): string {
  return randomBytes(bytes).toString(kind === "hex" ? "hex" : "base64url");
}

export async function renderEnvTemplate(template: string, options: RenderOptions = {}): Promise<string> {
  const env = options.env ?? {};
  const lines = template.replace(/\r\n/g, "\n").split("\n");
  const trailingNewline = lines.at(-1) === "";
  if (trailingNewline) lines.pop();

  const rendered: string[] = [];
  for (const rawLine of lines) {
    if (rawLine.trimStart().startsWith("#")) {
      rendered.push(rawLine);
      continue;
    }

    let line = rawLine.replace(RANDOM_RE, (_match, kind: "base64" | "hex", size: string) =>
      generateRandom(kind, Number(size)),
    );

    const reqMatch = REQUIRED_RE.exec(line);
    if (reqMatch) {
      const name = reqMatch[1]!;
      const before = line.slice(0, reqMatch.index);
      const after = line.slice(reqMatch.index + reqMatch[0].length);
      if (ANY_PLACEHOLDER_RE.test(before) || ANY_PLACEHOLDER_RE.test(after)) throw new Error(UNSUPPORTED);

      const fromEnv = env[name];
      let value = fromEnv && !ANY_PLACEHOLDER_RE.test(fromEnv) ? fromEnv : "";
      if (!value) {
        if (!options.promptRequired) throw new Error(`${name} is required: export ${name} or run in a terminal`);
        // oxlint-disable-next-line no-await-in-loop -- WHY: terminal prompts must run one after another
        value = await options.promptRequired(name);
      }
      if (!value) throw new Error(`${name} is required`);
      if (/[\r\n]/.test(value)) throw new Error(`${name} must be a single line`);
      options.onRequiredSet?.(name, value.length);
      line = before + value + after;
    } else if (ANY_PLACEHOLDER_RE.test(line)) {
      throw new Error(UNSUPPORTED);
    }

    rendered.push(line);
  }

  return rendered.join("\n") + (trailingNewline ? "\n" : "");
}

export function parseArgs(argv: string[], defaultOut: string): { out: string; force: boolean; help: boolean } {
  let out = defaultOut;
  let force = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "-o" || arg === "--output") {
      const next = argv[++i];
      if (!next) throw new Error(`${arg} needs a path`);
      out = resolve(next);
    } else if (arg === "-f" || arg === "--force") {
      force = true;
    } else if (arg === "-h" || arg === "--help") {
      help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return { out, force, help };
}

export function writeAtomically(target: string, content: string): void {
  const tmp = resolve(dirname(target), `.${randomBytes(6).toString("hex")}.env.tmp`);
  try {
    writeFileSync(tmp, content, { encoding: "utf8", mode: 0o600 });
    try {
      chmodSync(tmp, 0o600);
    } catch {
      // WHY: Windows filesystems ignore POSIX permission bits
    }
    renameSync(tmp, target);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // WHY: the temporary file may not exist
    }
    throw error;
  }
}

async function promptLine(prompt: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await rl.question(prompt)).trim();
  } finally {
    rl.close();
  }
}

async function promptHidden(name: string): Promise<string> {
  const { stdin, stderr } = process;
  while (true) {
    stderr.write(`${name}: `);
    // oxlint-disable-next-line no-await-in-loop -- WHY: re-prompt until a non-empty value is entered
    const value = await new Promise<string>((resolveInput, rejectInput) => {
      let buffer = "";
      const wasRaw = stdin.isRaw;
      stdin.setRawMode(true);
      stdin.resume();

      const cleanup = () => {
        stdin.off("data", onData);
        stdin.setRawMode(Boolean(wasRaw));
        stdin.pause();
      };

      const onData = (chunk: Buffer) => {
        for (const char of chunk.toString("utf8")) {
          if (char === "\u0003") {
            cleanup();
            stderr.write("\n");
            rejectInput(new Error(`aborted while reading ${name}`));
            return;
          }
          if (char === "\r" || char === "\n") {
            cleanup();
            stderr.write("\n");
            resolveInput(buffer);
            return;
          }
          if (char === "\u007f" || char === "\b") {
            buffer = buffer.slice(0, -1);
            continue;
          }
          buffer += char;
        }
      };

      stdin.on("data", onData);
    });
    if (value) return value;
  }
}

async function main() {
  const root = resolve(import.meta.dir, "..");
  const { out, force, help } = parseArgs(process.argv.slice(2), resolve(root, ".env"));
  if (help) {
    console.log(USAGE);
    return;
  }

  const interactive = Boolean(process.stdin.isTTY);
  if (existsSync(out) && !force) {
    if (!interactive) throw new Error(`${out} exists; pass --force to overwrite`);
    const answer = await promptLine(`${out} exists. Overwrite? [y/N] `);
    if (!/^[yY]$/.test(answer)) throw new Error(`aborted, ${out} unchanged`);
  }

  const template = readFileSync(resolve(root, ".env.example"), "utf8");
  const content = await renderEnvTemplate(template, {
    env: process.env,
    promptRequired: interactive ? promptHidden : undefined,
    onRequiredSet: (name, length) => console.error(`${name} set (${length} chars)`),
  });

  writeAtomically(out, content);
  console.log(`Wrote ${out} (mode 600).`);
  console.log("Review BETTER_AUTH_URL and the OIDC settings, then run docker compose up -d.");
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(`init-env: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
