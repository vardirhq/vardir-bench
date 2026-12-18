export const steps = [
  { id: "welcome", label: "Welcome" },
  { id: "select_source", label: "Choose source phone" },
  { id: "setup_source", label: "Set up source phone" },
  { id: "select_target", label: "Choose target phone" },
  { id: "setup_target", label: "Set up target phone" },
  { id: "select", label: "Select transfer" },
  { id: "progress", label: "Transfer" },
  { id: "results", label: "Results" }
] as const;

export type StepId = (typeof steps)[number]["id"];
