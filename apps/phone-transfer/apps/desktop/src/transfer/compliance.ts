import type { TransferReport } from "../model/types";

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_PATTERN = /(?<!\w)(?:\+?\d[\d(). -]{7,}\d)(?!\w)/g;
const ADB_SERIAL_PATTERN = /\badb:[A-Za-z0-9._:-]+\b/g;
const POSIX_HOME_PATH_PATTERN = /\/home\/[A-Za-z0-9._-]+(?:\/[^\s]*)?/g;
const WINDOWS_HOME_PATH_PATTERN = /[A-Za-z]:\\Users\\[^\\\s]+(?:\\[^\s]*)?/g;

type RedactionResult = {
  text: string;
  changed: boolean;
};

function redactText(raw: string): RedactionResult {
  let text = raw;
  text = text.replace(EMAIL_PATTERN, "[REDACTED_EMAIL]");
  text = text.replace(PHONE_PATTERN, "[REDACTED_PHONE]");
  text = text.replace(ADB_SERIAL_PATTERN, "adb:[REDACTED_SERIAL]");
  text = text.replace(POSIX_HOME_PATH_PATTERN, "/home/[REDACTED_USER]");
  text = text.replace(WINDOWS_HOME_PATH_PATTERN, "C:\\Users\\[REDACTED_USER]");
  return { text, changed: text !== raw };
}

export function applyComplianceProfile(report: TransferReport, enabled: boolean): TransferReport {
  if (!enabled) return report;

  let redactedLogEntries = 0;
  let redactedModuleDetails = 0;
  const logs = report.logs.map((log) => {
    const redacted = redactText(log.message);
    if (redacted.changed) redactedLogEntries += 1;
    return redacted.changed ? { ...log, message: redacted.text } : log;
  });
  const modules = report.modules.map((module) => {
    const redacted = redactText(module.details);
    if (redacted.changed) redactedModuleDetails += 1;
    return redacted.changed ? { ...module, details: redacted.text } : module;
  });

  return {
    ...report,
    logs,
    modules,
    compliance: {
      enabled: true,
      profile: "pii_basic",
      redactedLogEntries,
      redactedModuleDetails
    }
  };
}

async function sha256Hex(text: string): Promise<string | null> {
  if (!("crypto" in globalThis) || typeof globalThis.crypto?.subtle?.digest !== "function") return null;
  const encoded = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
  const bytes = new Uint8Array(digest);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function withComplianceExportHash(report: TransferReport): Promise<TransferReport> {
  if (!report.compliance?.enabled) return report;
  const forHash = {
    ...report,
    compliance: {
      ...report.compliance,
      reportHashSha256: undefined
    }
  };
  const hash = await sha256Hex(JSON.stringify(forHash));
  if (!hash) return report;
  return {
    ...forHash,
    compliance: {
      ...forHash.compliance,
      reportHashSha256: hash
    }
  };
}
