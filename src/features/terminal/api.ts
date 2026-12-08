import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** @adr ADR-0074.D2 */
export const terminalSshHosts = () => invoke<string[]>("terminal_ssh_hosts");
/** @adr ADR-0074.D1 */
export const terminalOpen = (id: string, cwd: string | undefined, host: string | null, cols: number, rows: number) => invoke<void>("terminal_open", { id, cwd, host, cols, rows });
/** @adr ADR-0074.D1 */
export const terminalWrite = (id: string, data: string) => invoke<void>("terminal_write", { id, data });
/** @adr ADR-0074.D1 */
export const terminalResize = (id: string, cols: number, rows: number) => invoke<void>("terminal_resize", { id, cols, rows });
/** @adr ADR-0074.D3 */
export const terminalClose = (id: string) => invoke<void>("terminal_close", { id });
/** @adr ADR-0074.D1 */
export const onTerminalOutput = (id: string, handler: (data: string) => void) => listen<string>(`terminal-output:${id}`, (event) => handler(event.payload));
/** @adr ADR-0074.D3 */
export const onTerminalExit = (id: string, handler: () => void) => listen(`terminal-exit:${id}`, handler);
