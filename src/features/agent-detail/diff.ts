/**
 * Numbers diff lines from the counts in each hunk header; lines outside a hunk (file headers) are never counted.
 *
 * @adr ADR-0035.D2
 */
export function numberDiff(diff: string): string {
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  return diff.split("\n").map((line) => {
    const hunk = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
    if (hunk) {
      oldLine = parseInt(hunk[1], 10);
      oldLeft = hunk[2] === undefined ? 1 : parseInt(hunk[2], 10);
      newLine = parseInt(hunk[3], 10);
      newLeft = hunk[4] === undefined ? 1 : parseInt(hunk[4], 10);
      return `      ${line}`;
    }
    if ((oldLeft <= 0 && newLeft <= 0) || line.startsWith("\\")) return `      ${line}`;
    if (line.startsWith("+")) {
      newLeft--;
      return `     ${String(newLine++).padStart(4)} ${line}`;
    }
    if (line.startsWith("-")) {
      oldLeft--;
      return ` ${String(oldLine++).padStart(4)}      ${line}`;
    }
    oldLeft--;
    newLeft--;
    return ` ${String(oldLine++).padStart(4)} ${String(newLine++).padStart(4)} ${line}`;
  }).join("\n");
}
