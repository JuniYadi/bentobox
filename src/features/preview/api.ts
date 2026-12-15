import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0090.D1 */
export function isPreviewableUrl(href: string): boolean {
  return href.startsWith("http://") || href.startsWith("https://");
}

/** @adr ADR-0090.D1 */
export function previewWebviewLabel(tabId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < tabId.length; i += 1) {
    hash ^= tabId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `preview-${(hash >>> 0).toString(36)}`;
}

/** @adr ADR-0090.D1 @adr ADR-0090.D3 */
export async function previewOpen(
  label: string,
  url: string,
  bounds: { x: number; y: number; width: number; height: number },
): Promise<void> {
  await invoke("preview_open", { label, url, ...bounds });
}

/** @adr ADR-0090.D3 */
export async function previewSetBounds(
  label: string,
  bounds: { x: number; y: number; width: number; height: number },
  visible: boolean,
): Promise<void> {
  await invoke("preview_set_bounds", { label, ...bounds, visible });
}

/** @adr ADR-0090.D1 */
export async function previewNavigate(label: string, url: string): Promise<void> {
  await invoke("preview_navigate", { label, url });
}

/** @adr ADR-0090.D1 */
export async function previewReload(label: string): Promise<void> {
  await invoke("preview_reload", { label });
}

/** @adr ADR-0090.D1 */
export async function previewGoBack(label: string): Promise<void> {
  await invoke("preview_go_back", { label });
}

/** @adr ADR-0090.D1 */
export async function previewGoForward(label: string): Promise<void> {
  await invoke("preview_go_forward", { label });
}

/** @adr ADR-0090.D3 */
export async function previewClose(label: string): Promise<void> {
  await invoke("preview_close", { label });
}
