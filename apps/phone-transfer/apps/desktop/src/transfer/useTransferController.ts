import { useRef } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { TransferLog, TransferReport, ModuleResult } from "../model/types";
import { attachHandoffPackage, renderHandoffSheet } from "./handoff";
import { applyComplianceProfile, withComplianceExportHash } from "./compliance";
import { buildTransferReport } from "./report";
import { classifyTransferError } from "./errors";
import { runRealTransferEngine } from "./engine";
import type { TransferModuleProgressPatch } from "./engineTypes";
import type { Action, WizardState } from "../wizard/state";
import type { DeviceSlot } from "../model/types";

type UseTransferControllerParams = {
  isTauri: boolean;
  state: WizardState;
  stateRef: MutableRefObject<WizardState>;
  dispatch: Dispatch<Action>;
  sourceSlot: DeviceSlot;
  targetSlot: DeviceSlot;
  backupRootDir: string | null;
  restoreDir: string | null;
  backupEncryptEnabled: boolean;
  backupEncryptPassphrase: string;
  backupRestorePassphrase: string;
  cleanupModeEnabled: boolean;
  cleanupRemoveTransferFolders: boolean;
  complianceModeEnabled: boolean;
  sleep: (ms: number) => Promise<void>;
};

export function useTransferController(params: UseTransferControllerParams) {
  const {
    isTauri,
    state,
    stateRef,
    dispatch,
    sourceSlot,
    targetSlot,
    backupRootDir,
    restoreDir,
    backupEncryptEnabled,
    backupEncryptPassphrase,
    backupRestorePassphrase,
    cleanupModeEnabled,
    cleanupRemoveTransferFolders,
    complianceModeEnabled,
    sleep
  } = params;

  const transferAbortRef = useRef<AbortController | null>(null);
  const transferLogsRef = useRef<TransferLog[]>([]);
  const transferModuleResultsRef = useRef<ModuleResult[]>([]);

  const appendTransferLog = (log: TransferLog) => {
    transferLogsRef.current = [...transferLogsRef.current, log];
    dispatch({
      type: "transferTick",
      payload: {
        overall: stateRef.current.transfer.overall,
        phaseLabel: stateRef.current.transfer.phaseLabel,
        phaseProgress: stateRef.current.transfer.phaseProgress,
        etaSeconds: stateRef.current.transfer.etaSeconds,
        logsDelta: [log]
      }
    });
  };

  const setModuleProgress = (key: ModuleResult["key"], patch: TransferModuleProgressPatch) => {
    dispatch({ type: "transferModuleProgress", payload: { key, patch } });
  };

  const transferTick = (payload: { overall: number; phaseLabel: string; phaseProgress: number; etaSeconds?: number; message?: string }) => {
    const logsDelta: TransferLog[] = [];
    if (payload.message) {
      const log: TransferLog = { ts: Date.now(), level: "info", message: payload.message };
      transferLogsRef.current = [...transferLogsRef.current, log];
      logsDelta.push(log);
    }
    dispatch({
      type: "transferTick",
      payload: {
        overall: payload.overall,
        phaseLabel: payload.phaseLabel,
        phaseProgress: payload.phaseProgress,
        etaSeconds: payload.etaSeconds ?? 0,
        logsDelta
      }
    });
  };

  const createBaseReport = (outcome: TransferReport["outcome"], modules: ModuleResult[]): TransferReport =>
    buildTransferReport({
      source: sourceSlot,
      target: targetSlot,
      verifyHashes: stateRef.current.verify,
      outcome,
      modules,
      logs: transferLogsRef.current
    });

  const applyCompliance = (report: TransferReport) => applyComplianceProfile(report, complianceModeEnabled);
  const withHandoffAndCompliance = (report: TransferReport) => applyCompliance(attachHandoffPackage(report));

  const runRealTransfer = async () => {
    if (!isTauri) throw new Error("Real transfer requires the desktop (Tauri) app.");
    if (transferAbortRef.current) throw new Error("Transfer already running.");

    const abort = new AbortController();
    transferAbortRef.current = abort;
    transferLogsRef.current = [...stateRef.current.transfer.logs];
    transferModuleResultsRef.current = [];
    dispatch({ type: "startTransfer" });

    try {
      const result = await runRealTransferEngine(
        {
          sourceDeviceId: stateRef.current.sourceDeviceId,
          targetDeviceId: stateRef.current.targetDeviceId,
          modules: stateRef.current.modules.map((m) => ({ key: m.key, label: m.label, enabled: m.enabled })),
          verify: stateRef.current.verify,
          sourceHelperReady: stateRef.current.sourceHelperReady,
          targetHelperReady: stateRef.current.targetHelperReady,
          removeHelperAfter: stateRef.current.removeHelperAfter
        },
        {
          backupRootDir,
          restoreDir,
          backupEncryptEnabled,
          backupEncryptPassphrase,
          backupRestorePassphrase,
          cleanupModeEnabled,
          cleanupRemoveTransferFolders
        },
        abort.signal,
        {
          appendLog: appendTransferLog,
          transferTick,
          setModuleProgress,
          onModuleRecorded: (moduleResult) => {
            transferModuleResultsRef.current = [...transferModuleResultsRef.current, moduleResult];
          },
          sleep
        }
      );
      const report = createBaseReport(result.outcome, result.modules);
      report.cleanup = { enabled: cleanupModeEnabled, actions: result.cleanupActions };
      dispatch({ type: "transferFinished", payload: { report: withHandoffAndCompliance(report) } });
    } catch (e: unknown) {
      const isAbort = e instanceof Error && (e as { code?: string }).code === "ABORT_ERR";
      const rawMessage = e instanceof Error ? e.message : String(e);
      const classified = classifyTransferError(rawMessage);
      const message = isAbort ? "Canceled by user." : classified.message;
      const errorLog: TransferLog = { ts: Date.now(), level: isAbort || classified.isLinkIssue ? "warn" : "error", message };
      transferLogsRef.current = [...transferLogsRef.current, errorLog];
      const report = withHandoffAndCompliance(createBaseReport(isAbort ? "canceled" : "failed", transferModuleResultsRef.current));
      if (isAbort) dispatch({ type: "cancelTransfer", payload: { report } });
      else dispatch({ type: "transferFailed", payload: { errorMessage: message, report } });
    } finally {
      transferAbortRef.current = null;
    }
  };

  const startTransfer = () => {
    if (!isTauri) {
      const message = "Transfer requires the desktop Tauri app with ADB access. Simulator mode has been removed.";
      const errorLog: TransferLog = { ts: Date.now(), level: "error", message };
      transferLogsRef.current = [...state.transfer.logs, errorLog];
      const report = withHandoffAndCompliance(createBaseReport("failed", transferModuleResultsRef.current));
      dispatch({ type: "transferFailed", payload: { errorMessage: message, report } });
      return;
    }

    void runRealTransfer();
  };

  const cancelTransfer = () => {
    if (transferAbortRef.current) {
      appendTransferLog({ ts: Date.now(), level: "warn", message: "Cancel requested…" });
      transferAbortRef.current.abort();
    }
  };

  const downloadReport = async () => {
    const report = state.transfer.report;
    if (!report) return;
    const exportReport = await withComplianceExportHash(attachHandoffPackage(report));
    const blob = new Blob([JSON.stringify(exportReport, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `phone-transfer-report-${new Date().toISOString().replaceAll(":", "-")}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const downloadHandoff = async () => {
    const report = state.transfer.report;
    if (!report) return;
    const exportReport = await withComplianceExportHash(attachHandoffPackage(report));
    const text = renderHandoffSheet(exportReport);
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `phone-transfer-handoff-${new Date().toISOString().replaceAll(":", "-")}.txt`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return {
    startTransfer,
    cancelTransfer,
    downloadReport,
    downloadHandoff
  };
}
