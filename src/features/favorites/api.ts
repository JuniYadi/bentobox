import { invoke } from "@tauri-apps/api/core";

/** @adr ADR-0024.D2 */
/** @adr ADR-0032.D3 */
export interface Favorite {
  id: number;
  harness: string;
  model: string | null;
  effort: string | null;
  name: string;
}

/** @adr ADR-0024.D2 */
/** @adr ADR-0032.D3 */
export function favoritesList(): Promise<Favorite[]> {
  return invoke("favorites_list");
}

/** @adr ADR-0024.D2 */
/** @adr ADR-0032.D3 */
export function favoriteAdd(harness: string, model: string | null, effort: string | null, name: string): Promise<Favorite> {
  return invoke("favorite_add", { harness, model, effort, name });
}

/** @adr ADR-0024.D2 */
/** @adr ADR-0032.D3 */
export function favoriteRemove(id: number): Promise<void> {
  return invoke("favorite_remove", { id });
}
