import type { Dispatch, ReactNode } from "react";
import type { CloneSetupProbeResult, CloneTaskKey, DeviceInfo } from "../model/types";
import type { HelperHealthStatus } from "../helper/contracts";
import type { BatteryDiagnosticStatus } from "../native/helper";
import type { DeviceHealthSuiteResult } from "../diagnostics/healthSuite";
import type { HelperLinkState } from "../wizard/setupCards";
import { attachHandoffPackage } from "../transfer/handoff";
import { DiagnosticsActionBar } from "../diagnostics/DiagnosticsActionBar";
import { TARGET_HELPER_LOCAL_PORT } from "../native/helper";
import { DevicePicker, LogPanel, ResultsPanel } from "../wizard/Panels";
import { EndpointCard, HelperControls } from "../wizard/advancedTools";
import { SetupConnectionCard } from "../wizard/setupCards";
import type { Action, WizardState } from "../wizard/state";
import { LogoMark } from "../ui/icons";
import { Button, Progress, ToggleRow } from "../ui/primitives";

type PickerDevice = {
  info: DeviceInfo;
  status: "connected" | "unauthorized" | "offline" | "empty";
  detail?: string;
  helperCompatibility?: "ok" | "unsupported" | "unknown";
};

export function TransferWorkflowContent(props: {
  step: WizardState["step"];
  isTauri: boolean;
  state: WizardState;
  dispatch: Dispatch<Action>;
  pickerDevices: PickerDevice[];
  targetPickerEmptyHint: string;
  sourceDevice: DeviceInfo | null;
  targetDevice: DeviceInfo | null;
  backupRootDir: string | null;
  sourceCounts: { contacts?: number | null; photos?: number | null; videos?: number | null; music?: number | null; sms?: number | null } | null;
  sourceCountsMsg: string | null;
  selectedSizeGb: number;
  cleanupModeEnabled: boolean;
  cleanupRemoveTransferFolders: boolean;
  complianceModeEnabled: boolean;
  backupEncryptEnabled: boolean;
  backupEncryptPassphrase: string;
  backupRestorePassphrase: string;
  sourceBackupEncrypted: boolean;
  advancedLogsOpen: boolean;
  helperAutoBusyTarget: boolean;
  helperLinkTarget: HelperLinkState;
  helperMsgTarget: string | null;
  helperHealthTarget: HelperHealthStatus | null;
  cloneAssistBusyKey: CloneTaskKey | "verify_all" | null;
  cloneAssistMsg: string | null;
  cloneProbeByKey: Partial<Record<CloneTaskKey, CloneSetupProbeResult>>;
  cloneAssistIssuesOnly: boolean;
  appMigrationBusy: boolean;
  appMigrationMsg: string | null;
  deviceHealthBusy: boolean;
  batteryDiagSource: BatteryDiagnosticStatus | null;
  deviceHealthSuite: DeviceHealthSuiteResult | null;
  onSelectTarget: (id: string) => void;
  onPickDiskTarget: () => Promise<void>;
  onRetryTargetHelper: () => void;
  onSetTargetHelperMsg: (message: string | null) => void;
  onSetTargetHelperHealth: (health: HelperHealthStatus | null) => void;
  onRefreshSourceCounts: () => Promise<void>;
  onStartTransfer: () => void;
  onCancelTransfer: () => void;
  onViewResults: () => void;
  onSetAdvancedLogsOpen: (open: boolean) => void;
  onToggleCleanupMode: () => void;
  onToggleCleanupRemoveTransferFolders: () => void;
  onToggleComplianceMode: () => void;
  onToggleBackupEncryptEnabled: () => void;
  onSetBackupEncryptPassphrase: (value: string) => void;
  onSetBackupRestorePassphrase: (value: string) => void;
  onDownloadDeviceHealthSuite: () => void;
  onDownloadDiagnosticsJson: () => void;
  onDownloadHandoff: () => void;
  onDownloadReport: () => void;
  onResetSession: () => void;
  onOpenCloneTaskScreen: (key: CloneTaskKey) => Promise<void>;
  onAutoVerifyCloneSetup: () => Promise<void>;
  onToggleCloneAssistIssuesOnly: () => void;
  onAnalyzeAppMigration: () => Promise<void>;
  hasTransferReport: boolean;
}) {
  const {
    step,
    isTauri,
    state,
    dispatch,
    pickerDevices,
    targetPickerEmptyHint,
    sourceDevice,
    targetDevice,
    backupRootDir,
    sourceCounts,
    sourceCountsMsg,
    selectedSizeGb,
    cleanupModeEnabled,
    cleanupRemoveTransferFolders,
    complianceModeEnabled,
    backupEncryptEnabled,
    backupEncryptPassphrase,
    backupRestorePassphrase,
    sourceBackupEncrypted,
    advancedLogsOpen,
    helperAutoBusyTarget,
    helperLinkTarget,
    helperMsgTarget,
    helperHealthTarget,
    cloneAssistBusyKey,
    cloneAssistMsg,
    cloneProbeByKey,
    cloneAssistIssuesOnly,
    appMigrationBusy,
    appMigrationMsg,
    deviceHealthBusy,
    batteryDiagSource,
    deviceHealthSuite,
    onSelectTarget,
    onPickDiskTarget,
    onRetryTargetHelper,
    onSetTargetHelperMsg,
    onSetTargetHelperHealth,
    onRefreshSourceCounts,
    onStartTransfer,
    onCancelTransfer,
    onViewResults,
    onSetAdvancedLogsOpen,
    onToggleCleanupMode,
    onToggleCleanupRemoveTransferFolders,
    onToggleComplianceMode,
    onToggleBackupEncryptEnabled,
    onSetBackupEncryptPassphrase,
    onSetBackupRestorePassphrase,
    onDownloadDeviceHealthSuite,
    onDownloadDiagnosticsJson,
    onDownloadHandoff,
    onDownloadReport,
    onResetSession,
    onOpenCloneTaskScreen,
    onAutoVerifyCloneSetup,
    onToggleCloneAssistIssuesOnly,
    onAnalyzeAppMigration,
    hasTransferReport
  } = props;

  if (step === "select_target") {
    return (
      <div className="space-y-6">
        <section className="rounded-[18px] bg-white px-5 py-4 ring-1 ring-slate-300">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">Destination</div>
              <div className="mt-1 text-lg font-semibold text-slate-900">Choose where the transfer should land</div>
              <div className="mt-1 text-sm text-slate-600">Select another phone for a live migration, or save a backup to this computer.</div>
            </div>
            <div className="min-w-[220px] rounded-[14px] bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
              <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500">Source selected</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{sourceDevice?.name ?? "Backup folder"}</div>
            </div>
          </div>
        </section>
        <DevicePicker
          title={undefined}
          devices={pickerDevices.filter((d) => d.info.id !== state.sourceDeviceId)}
          selectedId={state.targetDeviceId}
          onSelect={onSelectTarget}
          emptyHint={targetPickerEmptyHint}
          extras={
            <button
              type="button"
              onClick={() => void onPickDiskTarget()}
              className="w-full overflow-hidden rounded-[18px] bg-white text-left ring-1 ring-slate-300 transition hover:bg-slate-50"
            >
              <div className="bg-slate-50 px-4 py-4 ring-1 ring-inset ring-slate-200/80">
                <div className="flex items-start justify-between gap-3">
                  <div className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Backup destination</div>
                  <span className="rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-300">Disk</span>
                </div>
                <div className="mt-3 grid place-items-center">
                  <div className="grid h-14 w-14 place-items-center rounded-2xl bg-white ring-1 ring-slate-300">
                    <LogoMark />
                  </div>
                </div>
              </div>
              <div className="px-4 pb-4 pt-3">
                <div className="truncate text-base font-semibold text-slate-900">Save a backup to this computer</div>
                <div className="mt-1 text-sm text-slate-600">Export transfer data to a desk-managed folder instead of another phone.</div>
                {state.targetDeviceId.startsWith("disk:") && backupRootDir ? (
                  <div className="mt-3 truncate rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-slate-600 ring-1 ring-slate-300/60">Selected: {backupRootDir}</div>
                ) : null}
              </div>
            </button>
          }
        />
      </div>
    );
  }

  if (step === "setup_target") {
    return (
      <div className="space-y-6">
        <SetupConnectionCard
          title="Target phone"
          device={targetDevice}
          connectionStatus={state.targetStatus}
          helperBusy={helperAutoBusyTarget}
          helperReady={state.targetHelperReady}
          linkState={helperLinkTarget}
          helperMsg={helperMsgTarget}
          helperHealth={helperHealthTarget}
          onRetry={onRetryTargetHelper}
          advanced={
            isTauri && state.targetStatus === "connected" && state.targetDeviceId.startsWith("adb:") ? (
              <HelperControls
                title="Advanced helper controls"
                enabled
                deviceId={state.targetDeviceId}
                localPort={TARGET_HELPER_LOCAL_PORT}
                externalBusy={helperAutoBusyTarget}
                onMessage={onSetTargetHelperMsg}
                onHealth={(health) => {
                  onSetTargetHelperHealth(health);
                  if (health?.ok) dispatch({ type: "setHelperReady", which: "target", ready: true });
                }}
              />
            ) : null
          }
        />
      </div>
    );
  }

  if (step === "select") {
    return (
      <div className="space-y-6">
        <section className="rounded-[18px] bg-white px-5 py-4 ring-1 ring-slate-300">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-[160px] flex-1 rounded-[14px] bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
              <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500">Source</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{sourceDevice?.name ?? "Backup folder"}</div>
            </div>
            <div className="min-w-[160px] flex-1 rounded-[14px] bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
              <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500">Target</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{targetDevice?.name ?? (state.targetDeviceId.startsWith("disk:") ? "Computer backup" : "No target")}</div>
            </div>
            <div className="min-w-[160px] flex-1 rounded-[14px] bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
              <div className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-slate-500">Selected size</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{selectedSizeGb > 0 ? `${selectedSizeGb.toFixed(1)} GB` : "Estimating"}</div>
            </div>
          </div>
        </section>
        {isTauri && state.sourceDeviceId.startsWith("adb:") ? (
          <div className="rounded-[18px] bg-white p-4 ring-1 ring-slate-300">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">Source inventory</div>
                <div className="mt-1 text-base font-semibold text-slate-900">What we can see on the source phone</div>
                <div className="mt-1 text-sm text-slate-600">
                  {sourceCountsMsg ?? sourceCounts ? "Showing what’s on the source phone (best-effort)." : "Connect and set up the source helper to see counts."}
                </div>
              </div>
              <Button variant="secondary" disabled={!state.sourceHelperReady} onClick={() => void onRefreshSourceCounts()}>
                Refresh
              </Button>
            </div>
            {sourceCounts ? (
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                <CountCard label="Photos" value={sourceCounts.photos} />
                <CountCard label="Videos" value={sourceCounts.videos} />
                <CountCard label="Music" value={sourceCounts.music} />
                <CountCard label="Contacts" value={sourceCounts.contacts} />
                <CountCard label="SMS" value={sourceCounts.sms} />
              </div>
            ) : sourceCountsMsg ? (
              <div className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700 ring-1 ring-slate-300/70">{sourceCountsMsg}</div>
            ) : null}
          </div>
        ) : null}
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_320px]">
          <div className="space-y-4">
            {state.modules.map((m) => (
              <ToggleRow
                key={m.key}
                checked={m.enabled}
                onChange={() => dispatch({ type: "toggleModule", key: m.key })}
                label={m.label}
                description={(() => {
                  const byKey: Record<string, number | null | undefined> = {
                    photos: sourceCounts?.photos,
                    videos: sourceCounts?.videos,
                    music: sourceCounts?.music,
                    contacts: sourceCounts?.contacts,
                    sms: sourceCounts?.sms
                  };
                  const actual = byKey[m.key];
                  if (typeof actual === "number") return `${actual.toLocaleString()} on source`;
                  return "Count and size will be measured from the source phone.";
                })()}
              />
            ))}
          </div>
          <div className="space-y-4">
            <div className="rounded-[18px] bg-white px-4 py-4 ring-1 ring-slate-300">
              <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">Transfer summary</div>
              <div className="mt-1 text-xl font-semibold tracking-tight text-slate-900">{selectedSizeGb > 0 ? `${selectedSizeGb.toFixed(1)} GB` : "Unknown size"}</div>
              <div className="mt-1 text-sm text-slate-600">Estimated payload selected for this handoff.</div>
            </div>

            {!cleanupModeEnabled ? (
              <ToggleRow
                checked={state.removeHelperAfter}
                onChange={() => dispatch({ type: "toggleRemoveHelperAfter" })}
                label="Remove helper app from both phones after transfer"
                description="Recommended for privacy once transfer finishes."
              />
            ) : null}
            <ToggleRow checked={cleanupModeEnabled} onChange={onToggleCleanupMode} label="Cleanup mode" description="Run post-transfer cleanup actions on connected phones." />
            <ToggleRow
              checked={complianceModeEnabled}
              onChange={onToggleComplianceMode}
              label="Compliance mode (PII redaction)"
              description="Redact sensitive details from report logs and module notes."
            />
          </div>
        </div>
        {complianceModeEnabled ? (
          <div className="rounded-[18px] bg-white px-4 py-4 ring-1 ring-slate-300">
            <div className="text-sm font-semibold text-stone-900">Compliance profile</div>
            <div className="mt-1 text-sm text-stone-600">`pii_basic`: emails, phone-like values, adb serials, and home-directory paths are redacted in reports.</div>
          </div>
        ) : null}
        {cleanupModeEnabled ? (
          <div className="rounded-2xl bg-white px-4 py-4 ring-1 ring-slate-300">
            <div className="text-sm font-semibold text-stone-900">Cleanup actions</div>
            <div className="mt-3 grid gap-3">
              <ToggleRow
                checked={state.removeHelperAfter}
                onChange={() => dispatch({ type: "toggleRemoveHelperAfter" })}
                label="Remove helper app"
                description="Uninstall helper from connected source/target phones."
              />
              <ToggleRow
                checked={cleanupRemoveTransferFolders}
                onChange={onToggleCleanupRemoveTransferFolders}
                label="Remove transfer folders"
                description="Delete `/sdcard/*/PhoneTransfer` cleanup folders on connected phones."
              />
            </div>
          </div>
        ) : null}
        {state.targetDeviceId.startsWith("disk:") ? (
          <>
            <ToggleRow
              checked={backupEncryptEnabled}
              onChange={onToggleBackupEncryptEnabled}
              label="Encrypt backup with passphrase"
              description="Protect backup files on disk. Required to restore encrypted backups."
            />
            {backupEncryptEnabled ? (
              <label className="block rounded-2xl bg-white px-4 py-4 ring-1 ring-slate-300">
                <div className="text-sm font-semibold text-stone-900">Backup passphrase</div>
                <input
                  type="password"
                  value={backupEncryptPassphrase}
                  onChange={(e) => onSetBackupEncryptPassphrase(e.currentTarget.value)}
                  placeholder="At least 8 characters"
                  className="mt-2 w-full"
                />
              </label>
            ) : null}
          </>
        ) : null}
        {state.sourceDeviceId.startsWith("file:") && sourceBackupEncrypted ? (
          <label className="block rounded-2xl bg-white px-4 py-4 ring-1 ring-slate-300">
            <div className="text-sm font-semibold text-stone-900">Encrypted backup detected</div>
            <div className="mt-1 text-sm text-stone-600">Enter passphrase to decrypt during restore.</div>
            <input
              type="password"
              value={backupRestorePassphrase}
              onChange={(e) => onSetBackupRestorePassphrase(e.currentTarget.value)}
              placeholder="Backup passphrase"
              className="mt-2 w-full"
            />
          </label>
        ) : null}
      </div>
    );
  }

  if (step === "progress") {
    const enabledModules = state.modules.filter((m) => m.enabled);
    const finishedModules = enabledModules.filter((m) => {
      const status = state.transfer.moduleProgress[m.key]?.status;
      return status === "done" || status === "failed" || status === "skipped";
    }).length;
    const overallPct = Math.round(Math.max(0, Math.min(1, state.transfer.overall)) * 100);
    const statusLabel = state.transfer.status === "running" ? etaLabel(state.transfer.etaSeconds) : state.transfer.status.toUpperCase();

    return (
      <div className="space-y-6">
        <div className="rounded-[18px] bg-white p-5 ring-1 ring-slate-300">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Transfer running</div>
              <div className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{state.transfer.phaseLabel}</div>
              <div className="mt-1 text-sm text-slate-600">Stay on this page while the transfer runs. Advanced details remain available below when needed.</div>
            </div>
            <div className="flex items-center gap-2">
              <div className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 ring-1 ring-slate-200">{statusLabel}</div>
              {state.transfer.status === "idle" || state.transfer.status === "failed" || state.transfer.status === "completed" ? (
                <Button variant="primary" onClick={onStartTransfer}>
                  Start
                </Button>
              ) : (
                <Button variant="danger" onClick={onCancelTransfer}>
                  Cancel
                </Button>
              )}
            </div>
          </div>
          <div className="mt-4">
            <Progress value={state.transfer.overall} />
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Overall</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{overallPct}% complete</div>
            </div>
            <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Modules</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">
                {finishedModules}/{enabledModules.length} finished
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Selected data</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">{selectedSizeGb > 0 ? `${selectedSizeGb.toFixed(1)} GB` : "Unknown"}</div>
            </div>
          </div>
        </div>

        <div className="grid gap-6 xl:grid-cols-[minmax(250px,320px)_minmax(0,1fr)_minmax(250px,320px)]">
          <EndpointCard
            title="Source"
            device={sourceDevice}
            kind={state.sourceDeviceId.startsWith("file:") ? "folder" : "phone"}
            status={state.sourceDeviceId.startsWith("file:") ? "Backup folder" : state.sourceStatus === "connected" ? "Connected" : "Not connected"}
          />

          <div className="rounded-[18px] bg-white p-5 ring-1 ring-slate-300">
            <div className="flex items-center justify-between gap-3">
              <div className="text-sm font-semibold text-slate-900">Module progress</div>
              <div className="text-xs font-semibold text-slate-500">{enabledModules.length} active</div>
            </div>
            <div className="mt-3 max-h-[52vh] space-y-3 overflow-auto pr-1">
              {enabledModules.map((m) => {
                const mp = state.transfer.moduleProgress[m.key];
                const total = mp?.total ?? null;
                const done = mp?.done ?? 0;
                const frac = total && total > 0 ? Math.min(1, done / total) : mp?.status === "done" ? 1 : 0;
                const status = mp?.status ?? "idle";
                const moduleStatusLabel =
                  status === "running" ? "Working" : status === "done" ? "Done" : status === "failed" ? "Blocked" : status === "skipped" ? "Skipped" : "Queued";
                const tone =
                  status === "done" ? "text-emerald-700" : status === "failed" ? "text-rose-700" : status === "running" ? "text-slate-700" : "text-slate-500";
                return (
                  <div key={m.key} className="rounded-xl bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-slate-900">{m.label}</div>
                        <div className="mt-1 truncate text-xs text-slate-600">{mp?.current ?? mp?.note ?? "Waiting…"}</div>
                      </div>
                      <div className={`text-xs font-semibold ${tone}`}>{moduleStatusLabel}</div>
                    </div>
                    <div className="mt-3">
                      <Progress value={frac} />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-[11px] font-semibold text-slate-500">
                      <div>{total ? `${total.toLocaleString()} detected` : "—"}</div>
                      <div>{total ? `${done.toLocaleString()} transferred` : status === "done" ? "Done" : "—"}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <EndpointCard
            title="Target"
            device={targetDevice}
            kind={state.targetDeviceId.startsWith("disk:") ? "folder" : "phone"}
            status={state.targetDeviceId.startsWith("disk:") ? "Backup folder" : state.targetStatus === "connected" ? "Connected" : "Not connected"}
          />
        </div>

        {state.transfer.errorMessage ? (
          <div className="rounded-2xl border border-rose-200/70 bg-rose-50 px-5 py-4 text-sm text-rose-800">
            <div className="font-semibold">Transfer issue</div>
            <div className="mt-1">{state.transfer.errorMessage}</div>
          </div>
        ) : null}
        <details className="group" open={advancedLogsOpen} onToggle={(e) => onSetAdvancedLogsOpen(e.currentTarget.open)}>
          <summary className="cursor-pointer list-none rounded-xl px-2 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100">
            Advanced details
            <span className="ml-2 text-xs font-semibold text-slate-500">Logs</span>
          </summary>
          <div className="mt-3 rounded-2xl bg-white p-4 ring-1 ring-slate-300/70">
            <LogPanel logs={state.transfer.logs} />
          </div>
        </details>
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onViewResults} disabled={!state.transfer.report}>
            View results
          </Button>
        </div>
      </div>
    );
  }

  if (step === "results") {
    return (
      <div className="space-y-6">
        <StageHero
          eyebrow="Results"
          title={state.transfer.report ? "Transfer summary is ready" : "Waiting for the transfer report"}
          description="Share the outcome with the customer first, then use the export and follow-up tools if the desk needs them."
        />
        {state.transfer.report ? (
          <ResultsPanel
            report={attachHandoffPackage(state.transfer.report)}
            onCloneTaskToggle={(key, done) => dispatch({ type: "setCloneTaskDone", key, done })}
            onCloneTaskOpen={(key) => void onOpenCloneTaskScreen(key)}
            onCloneAutoVerify={() => void onAutoVerifyCloneSetup()}
            cloneAssistBusyKey={cloneAssistBusyKey}
            cloneAssistMsg={cloneAssistMsg}
            cloneProbeByKey={cloneProbeByKey}
            cloneAssistIssuesOnly={cloneAssistIssuesOnly}
            onToggleCloneAssistIssuesOnly={onToggleCloneAssistIssuesOnly}
            appMigrationBusy={appMigrationBusy}
            appMigrationMsg={appMigrationMsg}
            onAnalyzeAppMigration={() => void onAnalyzeAppMigration()}
            canAnalyzeAppMigration={isTauri && state.sourceDeviceId.startsWith("adb:") && state.targetDeviceId.startsWith("adb:")}
          />
        ) : (
          <div className="text-sm text-slate-600">No report yet.</div>
        )}
        <DiagnosticsActionBar
          workflowMode="transfer"
          showHealthActions={false}
          deviceHealthBusy={deviceHealthBusy}
          sourceDeviceId={state.sourceDeviceId}
          hasTransferReport={hasTransferReport}
          batterySource={batteryDiagSource}
          deviceHealthSuite={deviceHealthSuite}
          onRunDeviceHealthSuite={() => Promise.resolve()}
          onDownloadDeviceHealthSuite={onDownloadDeviceHealthSuite}
          onDownloadDiagnosticsJson={onDownloadDiagnosticsJson}
          onDownloadHandoff={onDownloadHandoff}
          onDownloadReport={onDownloadReport}
          onResetSession={onResetSession}
        />
      </div>
    );
  }

  return null;
}

function CountCard({ label, value }: { label: string; value: number | null | undefined }) {
  return (
    <div className="rounded-[16px] bg-slate-50 px-4 py-3 ring-1 ring-slate-200">
      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">{label}</div>
      <div className="mt-1 text-sm font-semibold text-slate-900">{typeof value === "number" ? value.toLocaleString() : "—"}</div>
    </div>
  );
}

function StageHero({
  eyebrow,
  title,
  description,
  aside
}: {
  eyebrow: string;
  title: string;
  description: string;
  aside?: ReactNode;
}) {
  return (
    <section className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(280px,0.8fr)]">
      <div className="rounded-[18px] bg-white px-5 py-5 ring-1 ring-slate-300">
        <div className="text-[11px] font-extrabold uppercase tracking-[0.18em] text-slate-500">{eyebrow}</div>
        <div className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px]">{title}</div>
        <div className="mt-2 max-w-[56ch] text-sm leading-6 text-slate-600">{description}</div>
      </div>
      {aside ? <div className="self-stretch">{aside}</div> : null}
    </section>
  );
}

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[16px] bg-white px-4 py-4 ring-1 ring-slate-300">
      <div className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-slate-500">{label}</div>
      <div className="mt-2 text-base font-semibold text-slate-900">{value}</div>
    </div>
  );
}

function etaLabel(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "RUNNING";
  const mins = Math.round(seconds / 60);
  if (mins < 1) return "<1 min left";
  if (mins === 1) return "1 min left";
  return `${mins} min left`;
}
