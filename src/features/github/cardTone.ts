/** @adr ADR-0072.D1 */
export type CardTone = "success" | "warning" | "danger" | "neutral";

/** @adr ADR-0072.D1 Card border/background tint by meaning; text headings always carry the same meaning too. */
export const cardToneClass: Record<CardTone, string> = {
  success: "border-success/40 bg-success/5",
  warning: "border-warning/40 bg-warning/5",
  danger: "border-danger/40 bg-danger/5",
  neutral: "",
};
