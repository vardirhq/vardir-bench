import type { TransferReport } from "../model/types";

function summarizeOutcome(outcome: TransferReport["outcome"]) {
  if (outcome === "success") return "Transfer finished successfully.";
  if (outcome === "partial") return "Transfer finished with partial success.";
  if (outcome === "canceled") return "Transfer was canceled.";
  return "Transfer failed.";
}

export function attachHandoffPackage(report: TransferReport): TransferReport {
  const failedModules = report.modules.filter((m) => m.status === "failed").map((m) => m.label);
  const cloneReady = (report.cloneSetup?.scorePct ?? 0) >= 80;
  const cleanupDone = !report.cleanup?.enabled || report.cleanup.actions.every((a) => !a.attempted || a.success);
  const complianceExported = !report.compliance?.enabled || !!report.compliance.reportHashSha256;
  const checklist: NonNullable<TransferReport["handoff"]>["checklist"] = [
    {
      key: "transfer_completed",
      label: "Transfer outcome acknowledged",
      done: report.outcome === "success" || report.outcome === "partial",
      detail: summarizeOutcome(report.outcome)
    },
    {
      key: "module_failures_reviewed",
      label: "Module failures reviewed",
      done: failedModules.length === 0,
      detail: failedModules.length === 0 ? "No module failures." : `Review issues in: ${failedModules.join(", ")}.`
    },
    {
      key: "clone_setup",
      label: "Clone setup tasks reviewed",
      done: cloneReady,
      detail: report.cloneSetup ? `${report.cloneSetup.scorePct}% complete.` : "Clone setup checklist not available."
    },
    {
      key: "app_migration",
      label: "App migration reviewed",
      done: !!report.appMigration,
      detail: report.appMigration ? `Missing apps: ${report.appMigration.missingPackages.length}.` : "Run app migration analysis."
    },
    {
      key: "cleanup",
      label: "Cleanup actions verified",
      done: cleanupDone,
      detail: !report.cleanup?.enabled ? "Cleanup mode disabled." : cleanupDone ? "Cleanup actions succeeded or were skipped safely." : "One or more cleanup actions failed."
    },
    {
      key: "compliance_export",
      label: "Compliance export captured",
      done: complianceExported,
      detail: !report.compliance?.enabled
        ? "Compliance mode disabled."
        : report.compliance.reportHashSha256
          ? `Report hash: ${report.compliance.reportHashSha256.slice(0, 16)}...`
          : "Save report to generate signed hash."
    }
  ];

  const readinessPct = checklist.length > 0 ? Math.round((checklist.filter((c) => c.done).length / checklist.length) * 100) : 0;
  return {
    ...report,
    handoff: {
      generatedAtIso: report.handoff?.generatedAtIso ?? new Date().toISOString(),
      readinessPct,
      checklist
    }
  };
}

export function renderHandoffSheet(report: TransferReport): string {
  const withHandoff = report.handoff ? report : attachHandoffPackage(report);
  const outcome = withHandoff.outcome === "success" ? "Success" : withHandoff.outcome === "partial" ? "Partial success" : withHandoff.outcome === "canceled" ? "Canceled" : "Failed";
  const sourceName = withHandoff.source.info?.name ?? "Unknown source";
  const targetName = withHandoff.target.info?.name ?? "Unknown target";
  const lines: string[] = [];
  lines.push("PORTLUNE TRANSFER HANDOFF");
  lines.push(`Generated: ${withHandoff.handoff?.generatedAtIso ?? withHandoff.createdAtIso}`);
  lines.push(`Outcome: ${outcome}`);
  lines.push(`Source: ${sourceName}`);
  lines.push(`Target: ${targetName}`);
  lines.push(`Readiness: ${withHandoff.handoff?.readinessPct ?? 0}%`);
  lines.push("");
  lines.push("MODULE SUMMARY");
  for (const m of withHandoff.modules) {
    lines.push(`- ${m.label}: ${m.status}`);
  }
  lines.push("");
  lines.push("CHECKLIST");
  for (const item of withHandoff.handoff?.checklist ?? []) {
    lines.push(`- [${item.done ? "x" : " "}] ${item.label} — ${item.detail}`);
  }
  lines.push("");
  lines.push("SIGN-OFF");
  lines.push("Technician name: ______________________________");
  lines.push("Customer name:   ______________________________");
  lines.push("Date:            ______________________________");
  lines.push("Notes: ________________________________________");
  lines.push("       ________________________________________");
  return lines.join("\n");
}
