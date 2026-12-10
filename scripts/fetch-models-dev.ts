// ADR-0084.D2: builds the gzipped models.dev snapshot that ships inside the app and is used
// until the first successful refresh. Usage: bun scripts/fetch-models-dev.ts [--from file.json]
import { gzipSync } from "node:zlib";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const URL = "https://models.dev/api.json";
const out = resolve(import.meta.dir, "../src-tauri/resources/models-dev.json.gz");

/** A snapshot is only worth shipping if it still looks like models.dev data. */
export function validate(raw: string): { providers: number; models: number } {
  const data = JSON.parse(raw) as Record<string, { models?: Record<string, unknown> }>;
  const providers = Object.keys(data).length;
  const models = Object.values(data).reduce((n, p) => n + Object.keys(p.models ?? {}).length, 0);
  if (providers < 10 || models < 100) throw new Error(`models.dev snapshot looks wrong: ${providers} providers, ${models} models`);
  return { providers, models };
}

if (import.meta.main) {
  const from = process.argv.indexOf("--from");
  const raw = from > 0 ? readFileSync(process.argv[from + 1], "utf8") : await (async () => {
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`GET ${URL} failed: ${res.status}`);
    return res.text();
  })();
  const { providers, models } = validate(raw);
  mkdirSync(dirname(out), { recursive: true });
  const gz = gzipSync(Buffer.from(raw), { level: 9 });
  writeFileSync(out, gz);
  console.log(`wrote ${out}: ${providers} providers, ${models} models, ${gz.length} bytes gzipped`);
}
