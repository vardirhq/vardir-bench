import type { HelperLinkState } from "../wizard/setupCards";

export function createHelperLinkState(): HelperLinkState {
  return { lastPingOkAt: null, lastPingErrorAt: null, consecutivePingFailures: 0, lastPingError: null };
}

export function resetHelperLinkFailures(state: HelperLinkState): HelperLinkState {
  return {
    lastPingOkAt: state.lastPingOkAt,
    lastPingErrorAt: null,
    consecutivePingFailures: 0,
    lastPingError: null
  };
}

export function applyPingSuccess(state: HelperLinkState, now: number): HelperLinkState {
  return {
    lastPingOkAt: now,
    lastPingErrorAt: state.lastPingErrorAt,
    consecutivePingFailures: 0,
    lastPingError: null
  };
}

export function applyPingFailure(state: HelperLinkState, now: number, errorMessage: string): HelperLinkState {
  return {
    lastPingOkAt: state.lastPingOkAt,
    lastPingErrorAt: now,
    consecutivePingFailures: state.consecutivePingFailures + 1,
    lastPingError: errorMessage
  };
}
