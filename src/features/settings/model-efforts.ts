/** @adr ADR-0030.D3 ADR-0045.D4 */
export type ModelEffortOverrides = Record<string, Record<string, string>>;

/** @adr ADR-0030.D3 ADR-0045.D4 */
export function parseModelEfforts(value: unknown): ModelEffortOverrides {
  if (value == null) return {};
  if (typeof value !== "string") throw new Error("Invalid model effort preferences");
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid model effort preferences");
  const unsafe = (key: string) => ["__proto__", "constructor", "prototype"].includes(key);
  for (const [harness, models] of Object.entries(parsed)) {
    if (!harness || harness.length > 128 || unsafe(harness) || !models || typeof models !== "object" || Array.isArray(models)) throw new Error("Invalid model effort preferences");
    for (const [model, effort] of Object.entries(models)) {
      if (!model.trim() || model.length > 256 || unsafe(model) || typeof effort !== "string" || !effort.trim() || effort.length > 64) throw new Error("Invalid model effort preferences");
    }
  }
  return parsed as ModelEffortOverrides;
}
