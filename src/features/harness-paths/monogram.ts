/** @adr ADR-0033.D1 ADR-0045.D1 */
export function getHarnessMonogram(harnessId: string): string {
  switch (harnessId.toLowerCase()) {
    case "claude":
      return "Cl";
    case "codex":
      return "Cx";
    case "omp":
      return "om";
    case "opencode":
      return "Op";
    case "agy":
      return "Ag";
    case "pi":
      return "pi";
    default:
      return harnessId.slice(0, 2);
  }
}
