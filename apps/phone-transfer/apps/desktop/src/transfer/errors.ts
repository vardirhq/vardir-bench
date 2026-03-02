export type ClassifiedTransferError = {
  message: string;
  isLinkIssue: boolean;
};

export function classifyTransferError(raw: string): ClassifiedTransferError {
  const lower = raw.toLowerCase();
  const linkIssue =
    lower.includes("device offline") ||
    lower.includes("device not found") ||
    lower.includes("no devices/emulators found") ||
    lower.includes("closed") ||
    lower.includes("connection reset") ||
    lower.includes("transport") ||
    lower.includes("timed out after") ||
    lower.includes("broken pipe");

  if (linkIssue) {
    return {
      isLinkIssue: true,
      message: `USB/ADB connection interrupted. Reconnect cable, keep phone unlocked, and approve any USB debugging prompts. Details: ${raw}`
    };
  }
  return { isLinkIssue: false, message: raw };
}
