import { useEffect, useState } from "react";
import { settingsGet } from "../settings/api";

/** Event dispatched when `general.file_wrap` changes in Settings. @adr ADR-0060.D1 */
export const FILE_WRAP_EVENT = "bentobox-file-wrap";

/** Whether file review wraps lines at 80 characters (enabled by default). @adr ADR-0060.D1 */
export function useFileWrap(): boolean {
  const [wrap, setWrap] = useState(true);

  useEffect(() => {
    let active = true;
    void settingsGet("general.file_wrap")
      .then((value) => {
        if (active && typeof value === "boolean") setWrap(value);
      })
      .catch(() => {});

    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === "boolean") setWrap(detail);
    };
    window.addEventListener(FILE_WRAP_EVENT, onChanged);
    return () => {
      active = false;
      window.removeEventListener(FILE_WRAP_EVENT, onChanged);
    };
  }, []);

  return wrap;
}
