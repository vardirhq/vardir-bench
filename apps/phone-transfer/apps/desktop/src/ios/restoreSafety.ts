export function buildIosWipeConfirmationToken(udid: string): string {
  const compact = udid.replace(/[^a-zA-Z0-9]/g, "");
  const suffix = compact.slice(-6).toUpperCase();
  return suffix.length > 0 ? `ERASE-${suffix}` : "ERASE";
}

export function validateIosWipeConfirmation(udid: string, input: string): boolean {
  return input.trim().toUpperCase() === buildIosWipeConfirmationToken(udid);
}
