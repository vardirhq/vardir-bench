import { HELPER_API_SCHEMA_VERSION, type HelperHealthStatus } from "./contracts";

export function getHelperCompatibilityError(health: HelperHealthStatus): string | null {
  if (!health.ok) {
    const detail =
      health.status === null
        ? health.bodyText ?? "Unknown network error."
        : `HTTP ${health.status}${health.bodyText ? ` — ${health.bodyText.slice(0, 200)}` : ""}`;
    return `Helper API not reachable (${detail}).`;
  }

  if (typeof health.schemaVersion === "number" && health.schemaVersion !== HELPER_API_SCHEMA_VERSION) {
    return `Helper version is incompatible. Installed schema ${health.schemaVersion}, desktop expects ${HELPER_API_SCHEMA_VERSION}. Reinstall or upgrade the helper app.`;
  }

  return null;
}

export function requireCompatibleHelper(health: HelperHealthStatus): HelperHealthStatus {
  const message = getHelperCompatibilityError(health);
  if (message) throw new Error(message);
  return health;
}
