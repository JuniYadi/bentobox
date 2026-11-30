import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

test("[ADR-0026.D1] asynchronous send and picker updates are guarded by the active session", async () => {
  const source = await readFile(new URL("./App.tsx", import.meta.url), "utf8");
  const picker = source.slice(source.indexOf("async function handlePickerSelection"), source.indexOf("async function handleSelectTeam"));
  const send = source.slice(source.indexOf("async function handleSend"), source.indexOf("return (", source.indexOf("async function handleSend")));
  expect(picker).toContain("if (activeSessionIdRef.current !== activeSession.id) return;");
  expect(send).toContain("if (activeSessionIdRef.current !== activeSession.id) return;");
  expect(send).toContain("activeSessionIdRef.current === activeSession.id && planGeneration.current === generation");
});
