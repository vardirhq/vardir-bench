export const HELPER_MIN_SDK = 24;

export function estimateApiLevel(androidVersion: string): number | null {
  const m = androidVersion.match(/^(\d+)(?:\.(\d+))?/);
  if (!m) return null;
  const major = Number(m[1]);
  const minor = Number(m[2] ?? "0");
  if (!Number.isFinite(major)) return null;
  if (major <= 6) return 23;
  if (major === 7) return minor >= 1 ? 25 : 24;
  if (major === 8) return minor >= 1 ? 27 : 26;
  if (major === 9) return 28;
  if (major === 10) return 29;
  if (major === 11) return 30;
  if (major === 12) return 31;
  if (major === 13) return 33;
  if (major >= 14) return 34;
  return null;
}

export function formatHelperSetupError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("INSTALL_FAILED_OLDER_SDK")) {
    const m = raw.match(/Requires newer sdk version #(\d+).*\(current version is #(\d+)\)/);
    const required = m?.[1] ?? String(HELPER_MIN_SDK);
    const current = m?.[2] ?? "?";
    const floorLabel = Number(required) >= 26 ? "Android 8.0+" : Number(required) >= 24 ? "Android 7.0+" : `API ${required}+`;
    return `Unsupported Android version on this phone (API ${current}). Helper requires API ${required} (${floorLabel}).`;
  }
  return raw;
}
