import { Medium } from "./Medium";
import {
  memo,
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { motion, AnimatePresence } from "framer-motion";
import { createPortal } from "react-dom";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  HiArrowPath,
  HiBolt,
  HiCheckCircle,
  HiCheck,
  HiChevronDown,
  HiAdjustmentsHorizontal,
  HiArrowRight,
  HiFolderOpen,
  HiCog6Tooth,
  HiDocumentArrowDown,
  HiExclamationTriangle,
  HiInformationCircle,
  HiMinus,
  HiOutlineSquare2Stack,
  HiSquare2Stack,
  HiXMark,
  HiXCircle,
} from "react-icons/hi2";
import clsx from "clsx";
import logoUrl from "../assets/mldc.svg";

type WarningSeverity = "Info" | "Warning" | "Danger";

type PartitionInfo = {
  path: string;
  mountpoint: string | null;
  fstype: string | null;
};

type DiskDevice = {
  path: string;
  name: string;
  size_bytes: number;
  size_human: string;
  model: string | null;
  serial: string | null;
  disk_sequence: string | null;
  rotational: boolean | null;
  read_only: boolean;
  removable: boolean;
  transport: string | null;
  mounted_partitions: PartitionInfo[];
};

type WarningItem = {
  severity: WarningSeverity;
  code: string;
  message: string;
};

type RuntimeStatus = {
  mode: "real" | "fake";
  is_root: boolean;
  has_lsblk: boolean;
  has_dd: boolean;
  errors: string[];
};

type RunPhase = "clone" | "verify";

type CloneProgress = {
  phase: RunPhase;
  bytes_copied: number;
  total_bytes: number;
  percent: number;
  speed_bytes_per_sec: number | null;
  elapsed_secs: number;
  eta_secs: number | null;
  raw_output: string[];
};

type CloneResult = {
  phase: RunPhase;
  success: boolean;
  bytes_copied: number;
  elapsed_secs: number;
  average_speed: number | null;
  final_message: string;
  verify_requested: boolean;
  verify_completed: boolean;
  raw_output: string[];
};

type StartCloneResponse = {
  run_id: string;
  command_preview: string;
  total_bytes: number;
  verify_after_clone: boolean;
};

type Phase = "setup" | "progress" | "result";
type SettingsTab = "general" | "safety" | "advanced";
type AppSettings = {
  defaultVerifyAfterClone: boolean;
  backgroundMotionEnabled: boolean;
  powerUserMode: boolean;
  expandLiveLogByDefault: boolean;
  expandRunDetailsByDefault: boolean;
  showExactByteValues: boolean;
  showWarningDiagnostics: boolean;
};

const stageBase = "flex w-full flex-col items-center text-center";
const VERIFY_DEFAULT_STORAGE_KEY = "mldc.verify-default";
const BACKGROUND_MOTION_STORAGE_KEY = "mldc.background-motion";
const SETTINGS_STORAGE_KEY = "mldc.settings.v1";
const EMPTY_LOG_LINES: string[] = [];
const DEFAULT_SETTINGS: AppSettings = {
  defaultVerifyAfterClone: false,
  backgroundMotionEnabled: true,
  powerUserMode: false,
  expandLiveLogByDefault: false,
  expandRunDetailsByDefault: false,
  showExactByteValues: false,
  showWarningDiagnostics: false,
};

const labels = {
  clone: "Clone disk",
  flash: "Flash image",
  create: "Create image",
  restore: "Restore image",
  health: "Disk health",
  read: "Readability test",
  benchmark: "Read benchmark",
  recover: "Recover data",
  wipe: "Wipe disk",
  signatures: "Remove signatures",
};
type Operation = keyof typeof labels;
const core: Operation[] = ["clone", "flash", "create", "restore"];
const advanced: Operation[] = [
  "health",
  "read",
  "benchmark",
  "recover",
  "wipe",
  "signatures",
];
const help: Record<Operation, string> = {
  clone: "Copy an entire drive to another drive of equal or greater capacity.",
  flash: "Write an ISO or IMG file directly to a drive.",
  create: "Save a complete, uncompressed copy of a drive to a new file.",
  restore: "Write a raw disk image back to a drive.",
  health: "Inspect SMART health and attributes with smartctl.",
  read: "Read the whole drive and stop at the first error.",
  benchmark:
    "Measure sequential read speed over the first GiB using direct I/O.",
  recover: "Use GNU ddrescue to save disk.img and disk.map in a new folder.",
  wipe: "Overwrite rotating media with zeros or request secure discard on flash storage.",
  signatures:
    "Remove whole-drive signatures and partition table markers with wipefs. File data may remain.",
};

export default function App() {
  const [listenersReady, setListenersReady] = useState(false);
  const [operation, setOperation] = useState<Operation>("clone");
  const [phase, setPhase] = useState<Phase>("setup");
  const [runtimeStatus, setRuntimeStatus] = useState<RuntimeStatus | null>(
    null,
  );
  const [devices, setDevices] = useState<DiskDevice[]>([]);
  const [sourcePath, setSourcePath] = useState("");
  const [targetPath, setTargetPath] = useState("");
  const [warnings, setWarnings] = useState<WarningItem[]>([]);
  const [progress, setProgress] = useState<CloneProgress | null>(null);
  const [result, setResult] = useState<CloneResult | null>(null);
  const [commandPreview, setCommandPreview] = useState("");
  const [verifyAfterClone, setVerifyAfterClone] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [savingReport, setSavingReport] = useState(false);
  const [savedReportPath, setSavedReportPath] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [showStopModal, setShowStopModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [appVersion, setAppVersion] = useState("0.1.2");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [windowIsMaximized, setWindowIsMaximized] = useState(false);
  const [windowIsFocused, setWindowIsFocused] = useState(true);

  const source = useMemo(
    () => devices.find((device) => device.path === sourcePath) ?? null,
    [devices, sourcePath],
  );
  const target = useMemo(
    () => devices.find((device) => device.path === targetPath) ?? null,
    [devices, targetPath],
  );
  const dangerWarnings = useMemo(
    () => warnings.filter((warning) => warning.severity === "Danger"),
    [warnings],
  );
  const showExactByteValues =
    settings.powerUserMode || settings.showExactByteValues;
  const showWarningDiagnostics =
    settings.powerUserMode || settings.showWarningDiagnostics;
  const showExpandedLiveLog =
    settings.powerUserMode || settings.expandLiveLogByDefault;
  const showExpandedRunDetails =
    settings.powerUserMode || settings.expandRunDetailsByDefault;

  useEffect(() => {
    void refreshState();
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const nextSettings = loadSettings();
    setSettings(nextSettings);
    setVerifyAfterClone(nextSettings.defaultVerifyAfterClone);

    void getVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion("0.1.2"));
  }, []);

  useEffect(() => {
    if (!sourcePath || !targetPath) {
      setWarnings([]);
      return;
    }

    let current = true;
    void invoke<WarningItem[]>("get_clone_warnings", {
      sourcePath,
      targetPath,
    })
      .then((items) => {
        if (current) setWarnings(items);
      })
      .catch((error) => {
        if (current) setErrorMessage(String(error));
      });
    return () => {
      current = false;
    };
  }, [sourcePath, targetPath, devices]);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    let unlistenResized: (() => void) | undefined;
    let unlistenFocusChanged: (() => void) | undefined;

    const syncWindowState = async () => {
      try {
        const [maximized, focused] = await Promise.all([
          appWindow.isMaximized(),
          appWindow.isFocused(),
        ]);
        setWindowIsMaximized(maximized);
        setWindowIsFocused(focused);
      } catch {
        setWindowIsMaximized(false);
        setWindowIsFocused(true);
      }
    };

    const setupWindowListeners = async () => {
      unlistenResized = await appWindow.onResized(() => {
        void syncWindowState();
      });
      unlistenFocusChanged = await appWindow.onFocusChanged(({ payload }) => {
        setWindowIsFocused(payload);
        void syncWindowState();
      });
    };

    void syncWindowState();
    void setupWindowListeners();

    return () => {
      unlistenResized?.();
      unlistenFocusChanged?.();
    };
  }, []);

  useEffect(() => {
    let unlistenProgress: (() => void) | undefined;
    let unlistenFinished: (() => void) | undefined;

    let disposed = false;
    const setupListeners = async () => {
      unlistenProgress = await listen<CloneProgress>(
        "clone-progress",
        (event) => {
          startTransition(() => {
            setProgress(event.payload);
            setPhase("progress");
          });
        },
      );

      if (disposed) {
        unlistenProgress();
        return;
      }
      unlistenFinished = await listen<CloneResult>(
        "clone-finished",
        (event) => {
          startTransition(() => {
            setShowStopModal(false);
            setResult(event.payload);
            setProgress(null);
            setStarting(false);
            setStopping(false);
            setShowLogs(
              showExpandedRunDetails ||
                !event.payload.success ||
                operation === "health",
            );
            setPhase("result");
          });
        },
      );
      if (disposed) unlistenFinished();
      else setListenersReady(true);
    };
    void setupListeners().catch((e) => setErrorMessage(String(e)));
    return () => {
      disposed = true;
      setListenersReady(false);
      unlistenProgress?.();
      unlistenFinished?.();
    };
  }, [showExpandedRunDetails, operation]);

  async function refreshState() {
    setRefreshing(true);
    setErrorMessage(null);

    try {
      const [status, detectedDevices] = await Promise.all([
        invoke<RuntimeStatus>("get_runtime_status"),
        invoke<DiskDevice[]>("list_devices"),
      ]);

      setRuntimeStatus(status);
      setDevices(detectedDevices);

      if (!detectedDevices.some((device) => device.path === sourcePath)) {
        setSourcePath("");
      }
      if (!detectedDevices.some((device) => device.path === targetPath)) {
        setTargetPath("");
      }
    } catch (error) {
      setErrorMessage(String(error));
    } finally {
      setRefreshing(false);
    }
  }

  const [image, setImage] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const fileIn = operation === "flash" || operation === "restore";
  const fileOut = operation === "create" || operation === "recover";
  const single = !fileIn && !fileOut && operation !== "clone";
  const destructive =
    fileIn || operation === "clone"
      ? target
      : operation === "wipe" || operation === "signatures"
        ? source
        : null;
  const disk = fileIn ? target : source;
  const blocked =
    operation === "clone" && source && target && source.path === target.path
      ? "Choose two different drives."
      : [source, target].some((d) => d?.mounted_partitions.length)
        ? "System and mounted drives are protected. Choose an idle drive."
        : destructive?.read_only
          ? "The selected drive is read-only."
          : dangerWarnings[0]?.message;
  const ready = Boolean(
    disk &&
    (operation !== "clone" || target) &&
    ((!fileIn && !fileOut) || image.startsWith("/")) &&
    listenersReady &&
    !blocked &&
    !starting &&
    !refreshing &&
    runtimeStatus?.is_root &&
    runtimeStatus.has_lsblk,
  );
  function choose(next: Operation) {
    setConfirmation("");
    setOperation(next);
    setImage("");
    setSourcePath("");
    setTargetPath("");
    setErrorMessage(null);
    setWarnings([]);
  }
  async function browse() {
    try {
      const path = await invoke<string | null>("pick_path", { save: fileOut });
      if (path) setImage(path);
    } catch (error) {
      setErrorMessage(String(error));
    }
  }
  async function beginRun() {
    if (!ready) return;
    setCommandPreview("");
    setStarting(true);
    setErrorMessage(null);
    setResult(null);
    setSavedReportPath(null);
    setShowLogs(showExpandedLiveLog || operation === "recover");
    setProgress({
      phase: "clone",
      bytes_copied: 0,
      total_bytes: 0,
      percent: 0,
      speed_bytes_per_sec: null,
      elapsed_secs: 0,
      eta_secs: null,
      raw_output: [],
    });
    setPhase("progress");
    try {
      const response = await invoke<StartCloneResponse>("start_operation", {
        request: {
          operation,
          disk,
          target: operation === "clone" ? target : null,
          image,
          confirmation,
          verify: verifyAfterClone,
        },
      });
      setCommandPreview(response.command_preview);
      setProgress((p) => p && { ...p, total_bytes: response.total_bytes });
    } catch (error) {
      setPhase("setup");
      setStarting(false);
      setProgress(null);
      setErrorMessage(String(error));
    }
  }

  async function stopClone() {
    setStopping(true);
    setShowStopModal(false);
    setErrorMessage(null);

    try {
      await invoke("stop_clone");
    } catch (error) {
      setErrorMessage(String(error));
      setStopping(false);
    }
  }

  async function saveRunReport() {
    if (!result || !runtimeStatus) {
      return;
    }

    setSavingReport(true);
    setSavedReportPath(null);
    setErrorMessage(null);

    const reportLines = [
      "Minimal Linux Disk Cloner Run Report",
      `Generated: ${new Date().toISOString()}`,
      `Mode: ${runtimeStatus.mode}`,
      `Operation: ${labels[operation]}`,
      `Source: ${fileIn ? image : source?.path}`,
      `Target: ${fileOut ? image : (destructive?.path ?? "None")}`,
      `Verification requested: ${result.verify_requested ? "yes" : "no"}`,
      `Verification completed: ${result.verify_completed ? "yes" : "no"}`,
      `Final phase: ${result.phase}`,
      `Success: ${result.success ? "yes" : "no"}`,
      `Bytes copied: ${result.bytes_copied}`,
      `Elapsed seconds: ${result.elapsed_secs}`,
      `Average speed: ${result.average_speed ?? 0}`,
      `Command: ${commandPreview || "Unavailable"}`,
      "",
      "Warnings at start:",
      ...(warnings.length === 0
        ? ["None"]
        : warnings.map(
            (warning) => `- [${warning.severity}] ${warning.message}`,
          )),
      "",
      "Final message:",
      result.final_message,
      "",
      "Raw output:",
      ...(result.raw_output.length === 0
        ? ["No output captured."]
        : result.raw_output),
    ];

    try {
      const path = await invoke<string>("save_run_report", {
        reportText: reportLines.join("\n"),
      });
      setSavedReportPath(path);
    } catch (error) {
      setErrorMessage(String(error));
    } finally {
      setSavingReport(false);
    }
  }

  function resetFlow() {
    choose(operation);
    setCommandPreview("");
    setPhase("setup");
    setProgress(null);
    setResult(null);
    setShowLogs(false);
    setStarting(false);
    setStopping(false);
    setSavingReport(false);
    setSavedReportPath(null);
    setShowStopModal(false);
    setErrorMessage(null);
    void refreshState();
  }

  return (
    <div
      className={clsx(
        "relative min-h-screen overflow-hidden shell text-slate-100",
        !settings.backgroundMotionEnabled && "app-motion-disabled",
      )}
    >
      <div className="relative flex min-h-screen w-full flex-col">
        <div className="w-full">
          <TitleBar
            refreshing={refreshing || phase !== "setup"}
            windowIsFocused={windowIsFocused}
            windowIsMaximized={windowIsMaximized}
            onOpenSettings={() => setShowSettingsModal(true)}
            onRefresh={() => void refreshState()}
          />
        </div>

        <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 pb-8 pt-2 sm:px-6 lg:px-8">
          <main className="flex flex-1 items-center justify-center py-6">
            <AnimatePresence mode="wait">
              {phase === "setup" && (
                <motion.section
                  key="setup"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="w-full max-w-6xl"
                >
                  <div className="workspace">
                    <nav aria-label="Operation">
                      {core.map((key) => (
                        <button
                          key={key}
                          aria-pressed={operation === key}
                          onClick={() => choose(key)}
                        >
                          {labels[key]}
                        </button>
                      ))}
                      <label
                        className={clsx(
                          "advanced",
                          !core.includes(operation) && "chosen",
                        )}
                      >
                        <HiAdjustmentsHorizontal /> Advanced <HiChevronDown />
                        <select
                          aria-label="Advanced"
                          value={core.includes(operation) ? "" : operation}
                          onChange={(e) => choose(e.target.value as Operation)}
                        >
                          <option value="" disabled>
                            Advanced tools
                          </option>
                          {advanced.map((key) => (
                            <option value={key} key={key}>
                              {labels[key]}
                            </option>
                          ))}
                        </select>
                      </label>
                    </nav>
                    <div className="heading">
                      <div>
                        <h2>{labels[operation]}</h2>
                        <p>{help[operation]}</p>
                      </div>
                      <button
                        onClick={() => void refreshState()}
                        disabled={refreshing}
                      >
                        <HiArrowPath
                          className={refreshing ? "animate-spin" : ""}
                        />
                        {devices.length} drives detected
                      </button>
                    </div>
                    <div className="media">
                      {(single ? [false] : [false, true]).map((output) => {
                        const isImage = output ? fileOut : fileIn;
                        const selected = output ? target : source;
                        const name = single
                          ? "Drive"
                          : output
                            ? "Target"
                            : "Source";
                        return (
                          <section
                            key={name}
                            className={output ? "destination" : ""}
                          >
                            <h3>
                              <span>{output ? "02" : "01"}</span>
                              {name}{" "}
                              {isImage
                                ? operation === "recover"
                                  ? "folder"
                                  : "image"
                                : single
                                  ? ""
                                  : "drive"}
                            </h3>
                            <div className="illustration">
                              <Medium output={output} image={isImage} />
                            </div>
                            {isImage ? (
                              <div className="path">
                                <input
                                  aria-label={name + " path"}
                                  placeholder={
                                    operation === "recover"
                                      ? "/path/new-folder"
                                      : operation === "flash"
                                        ? "/path/system.iso"
                                        : "/path/disk.img"
                                  }
                                  value={image}
                                  onChange={(e) => setImage(e.target.value)}
                                />
                                <button
                                  onClick={() => void browse()}
                                  aria-label="Browse files"
                                >
                                  <HiFolderOpen />
                                </button>
                              </div>
                            ) : (
                              <DeviceSelect
                                label={
                                  "Select " +
                                  name.toLowerCase() +
                                  (single ? "" : " drive")
                                }
                                value={selected?.path ?? ""}
                                onChange={
                                  output ? setTargetPath : setSourcePath
                                }
                                devices={devices}
                                selectedDevice={selected}
                                showExactByteValues={showExactByteValues}
                              />
                            )}
                            <p className="metadata">
                              {isImage
                                ? fileOut
                                  ? "Choose an unused absolute path"
                                  : operation === "flash"
                                    ? "ISO or IMG file"
                                    : "RAW, IMG or DD file"
                                : selected
                                  ? [
                                      formatAmount(
                                        selected.size_bytes,
                                        showExactByteValues,
                                      ),
                                      selected.model,
                                      selected.transport,
                                      settings.powerUserMode && selected.serial,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")
                                  : output
                                    ? "Data on this drive will be overwritten"
                                    : single
                                      ? "Select an unmounted drive"
                                      : "The original drive stays unchanged"}
                            </p>
                          </section>
                        );
                      })}
                      {!single && (
                        <div className="direction">
                          <HiArrowRight />
                        </div>
                      )}
                    </div>
                    <div className="actions">
                      {core.includes(operation) ? (
                        <label>
                          <input
                            type="checkbox"
                            checked={verifyAfterClone}
                            onChange={(e) =>
                              setVerifyAfterClone(e.target.checked)
                            }
                          />
                          <span>
                            Verify after writing
                            <small>
                              Compare every written byte with the source
                            </small>
                          </span>
                        </label>
                      ) : (
                        <p>
                          {operation === "wipe" && source
                            ? source.rotational === true
                              ? "Zero overwrite with comparison"
                              : source.rotational === false
                                ? "Secure discard required"
                                : "Unknown storage type"
                            : destructive
                              ? "Requires confirmation"
                              : "Source drive stays read-only"}
                        </p>
                      )}
                      <button
                        disabled={!ready}
                        onClick={() =>
                          destructive
                            ? dialog.current?.showModal()
                            : void beginRun()
                        }
                      >
                        {destructive
                          ? "Review and continue"
                          : labels[operation]}{" "}
                        <HiArrowRight />
                      </button>
                    </div>
                    <div role="alert" className="errors">
                      {[...(runtimeStatus?.errors ?? []), errorMessage, blocked]
                        .filter(Boolean)
                        .map((m) => (
                          <p key={m}>{m}</p>
                        ))}
                    </div>
                    {!!warnings.length && (
                      <WarningsPanel
                        warnings={warnings}
                        source={source}
                        target={target}
                        showDiagnostics={showWarningDiagnostics}
                      />
                    )}
                    <dialog ref={dialog} onClose={() => setConfirmation("")}>
                      <h2>Confirm {labels[operation].toLowerCase()}</h2>
                      <p>
                        {operation === "signatures"
                          ? "Removing signatures can make filesystems inaccessible."
                          : "This will permanently destroy data on the selected drive."}
                      </p>
                      <strong>
                        {destructive?.path} · {destructive?.model} ·{" "}
                        {destructive?.size_human} · {destructive?.serial}
                      </strong>
                      {!single && (
                        <p>Source · {fileIn ? image : source?.path}</p>
                      )}
                      <label>
                        Type <b>{destructive?.path}</b> to confirm
                        <input
                          autoComplete="off"
                          value={confirmation}
                          onChange={(e) => setConfirmation(e.target.value)}
                        />
                      </label>
                      <div>
                        <button onClick={() => dialog.current?.close()}>
                          Cancel
                        </button>
                        <button
                          disabled={
                            !ready || confirmation !== destructive?.path
                          }
                          onClick={() => {
                            dialog.current?.close();
                            void beginRun();
                          }}
                        >
                          {labels[operation]}
                        </button>
                      </div>
                    </dialog>
                  </div>
                </motion.section>
              )}

              {phase === "progress" && progress && (
                <ProgressScreen
                  operation={operation}
                  progress={progress}
                  commandPreview={commandPreview}
                  showLogs={showLogs}
                  stopping={stopping}
                  powerUserMode={settings.powerUserMode}
                  showExactByteValues={showExactByteValues}
                  onToggleLogs={() => setShowLogs((value) => !value)}
                  onRequestStop={() => setShowStopModal(true)}
                />
              )}

              {phase === "result" && result && (
                <ResultScreen
                  operation={operation}
                  result={result}
                  commandPreview={commandPreview}
                  showLogs={showLogs}
                  savingReport={savingReport}
                  savedReportPath={savedReportPath}
                  powerUserMode={settings.powerUserMode}
                  showExactByteValues={showExactByteValues}
                  onToggleLogs={() => setShowLogs((value) => !value)}
                  onSaveReport={() => void saveRunReport()}
                  onReset={resetFlow}
                />
              )}
            </AnimatePresence>
          </main>
          <footer>
            <span>
              {runtimeStatus?.mode === "fake"
                ? "Simulation · No disk writes"
                : runtimeStatus?.is_root
                  ? "Root access"
                  : "Discovery only"}
            </span>
            <span>MLDC v{appVersion}</span>
          </footer>

          <AnimatePresence>
            {showSettingsModal && (
              <SettingsModal
                appVersion={appVersion}
                runtimeStatus={runtimeStatus}
                settings={settings}
                onClose={() => setShowSettingsModal(false)}
                onSettingsChange={(nextSettings) => {
                  setSettings(nextSettings);
                  setVerifyAfterClone((current) =>
                    current === settings.defaultVerifyAfterClone
                      ? nextSettings.defaultVerifyAfterClone
                      : current,
                  );
                  if (typeof window !== "undefined") {
                    window.localStorage.setItem(
                      SETTINGS_STORAGE_KEY,
                      JSON.stringify(nextSettings),
                    );
                  }
                }}
              />
            )}
            {showStopModal && (
              <ConfirmModal
                title="Stop current run?"
                message="The current operation will stop. Any output may be incomplete."
                confirmLabel={stopping ? "Stopping…" : "Stop run"}
                cancelLabel="Keep running"
                onConfirm={() => void stopClone()}
                onCancel={() => {
                  if (!stopping) {
                    setShowStopModal(false);
                  }
                }}
                disabled={stopping}
              />
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

function ConfirmModal({
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  disabled,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  disabled: boolean;
}) {
  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !disabled) {
        onCancel();
      }
    }

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [disabled, onCancel]);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-6 backdrop-blur-sm"
    >
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.98 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
        className="w-full max-w-md rounded-[1.75rem] border border-white/10 bg-[#2a2f36] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.42)]"
      >
        <div className="flex items-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-full border border-rose-300/20 bg-rose-400/10 text-rose-200">
            <HiExclamationTriangle className="size-6" />
          </div>
          <div>
            <h3 className="text-xl font-semibold text-white">{title}</h3>
            <p className="mt-1 text-sm text-slate-300">{message}</p>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={disabled}
            className="rounded-full border border-white/10 bg-white/7 px-5 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={disabled}
            className="rounded-full border border-rose-300/20 bg-rose-400/12 px-5 py-2.5 text-sm font-semibold text-rose-100 transition hover:bg-rose-400/18 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {confirmLabel}
          </button>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

function TitleBar({
  refreshing,
  windowIsFocused,
  windowIsMaximized,
  onOpenSettings,
  onRefresh,
}: {
  refreshing: boolean;
  windowIsFocused: boolean;
  windowIsMaximized: boolean;
  onOpenSettings: () => void;
  onRefresh: () => void;
}) {
  const appWindow = getCurrentWindow();

  async function handleToggleMaximize() {
    await appWindow.toggleMaximize();
  }

  async function handleMinimize() {
    await appWindow.minimize();
  }

  async function handleClose() {
    await appWindow.close();
  }

  async function handleDoubleClick() {
    await handleToggleMaximize();
  }

  return (
    <header className={clsx("bar", !windowIsFocused && "opacity-90")}>
      <div
        data-tauri-drag-region
        onDoubleClick={() => void handleDoubleClick()}
        className="brand"
      >
        <img src={logoUrl} alt="" />
        <strong>MLDC</strong>
        <span>Minimal Linux Disk Cloner</span>
      </div>
      <button
        onClick={onRefresh}
        disabled={refreshing}
        aria-label="Refresh devices"
      >
        <HiArrowPath />
      </button>
      <button onClick={onOpenSettings} aria-label="Settings">
        <HiCog6Tooth />
      </button>
      <div className="flex gap-1 ml-3 pl-3 border-l border-white/10">
        <TitleBarButton
          label="Minimize window"
          onClick={() => void handleMinimize()}
        >
          <HiMinus className="size-5" />
        </TitleBarButton>
        <TitleBarButton
          label={windowIsMaximized ? "Restore window" : "Maximize window"}
          onClick={() => void handleToggleMaximize()}
        >
          {windowIsMaximized ? (
            <HiOutlineSquare2Stack className="size-4.5" />
          ) : (
            <HiSquare2Stack className="size-4.5" />
          )}
        </TitleBarButton>
        <TitleBarButton
          label="Close window"
          tone="danger"
          onClick={() => void handleClose()}
        >
          <HiXMark className="size-5" />
        </TitleBarButton>
      </div>
    </header>
  );
}

function TitleBarButton({
  label,
  tone = "default",
  onClick,
  children,
}: {
  label: string;
  tone?: "default" | "danger";
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={clsx(
        "inline-flex h-10 w-10 items-center justify-center rounded-xl border text-slate-100 transition",
        tone === "danger"
          ? "border-rose-300/18 bg-rose-400/8 hover:border-rose-300/30 hover:bg-rose-400/16"
          : "border-white/8 bg-white/6 hover:border-emerald-300/20 hover:bg-white/10",
      )}
    >
      {children}
    </button>
  );
}

const ProgressScreen = memo(function ProgressScreen({
  operation,
  progress,
  commandPreview,
  showLogs,
  stopping,
  powerUserMode,
  showExactByteValues,
  onToggleLogs,
  onRequestStop,
}: {
  operation: Operation;
  progress: CloneProgress;
  commandPreview: string;
  showLogs: boolean;
  stopping: boolean;
  powerUserMode: boolean;
  showExactByteValues: boolean;
  onToggleLogs: () => void;
  onRequestStop: () => void;
}) {
  const waiting =
    ["signatures", "health"].includes(operation) ||
    commandPreview.startsWith("blkdiscard");
  const deferredLogLines = useDeferredValue(
    showLogs ? progress.raw_output : EMPTY_LOG_LINES,
  );

  return (
    <motion.section
      key="progress"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="w-full max-w-4xl"
    >
      <div className="rounded-[2rem] bg-transparent p-8">
        <div className="text-center">
          <motion.div
            initial={{ opacity: 0.7 }}
            animate={{ opacity: [0.7, 1, 0.7] }}
            transition={{ duration: 1.6, repeat: Number.POSITIVE_INFINITY }}
            className="mx-auto flex size-18 items-center justify-center rounded-full border border-emerald-300/15 bg-white/6 text-emerald-300 shadow-[0_12px_36px_rgba(249,115,22,0.18)]"
          >
            <HiBolt className="size-8" />
          </motion.div>
          <h2 className="mt-6 text-4xl font-semibold tracking-tight text-white">
            {progress.phase === "verify"
              ? "Verification in progress"
              : labels[operation]}
          </h2>
          <p className="mt-3 text-base text-slate-300">
            {progress.phase === "verify"
              ? "Keep the app open until the verification pass completes."
              : "Keep the app open until the operation completes."}
          </p>
        </div>

        <div className="mt-8 overflow-hidden rounded-[1.75rem] border border-white/7 bg-[linear-gradient(180deg,rgba(255,255,255,0.07),rgba(255,255,255,0.03))] p-6 shadow-[0_12px_28px_rgba(0,0,0,0.18)]">
          <div className="flex items-end justify-between gap-6">
            <div>
              <p className="text-sm uppercase tracking-[0.24em] text-slate-400">
                {progress.phase === "verify" ? "Verifying" : labels[operation]}
              </p>
              <p className="mt-2 text-5xl font-semibold text-white">
                {waiting
                  ? "Working…"
                  : formatPercent(progress.percent, powerUserMode) + "%"}
              </p>
            </div>
            {!waiting && (
              <div className="text-right text-sm text-slate-400">
                <p>
                  {formatAmount(progress.bytes_copied, showExactByteValues)}{" "}
                  processed
                </p>
                <p>
                  {formatAmount(progress.total_bytes, showExactByteValues)}{" "}
                  total
                </p>
              </div>
            )}
          </div>

          <div className="mt-6 overflow-hidden rounded-full bg-[#16191f] ring-1 ring-white/5">
            <motion.div
              className="progress-bar-fill relative h-4 rounded-full bg-[linear-gradient(90deg,#fb923c,#f97316,#f59e0b)] shadow-[0_0_18px_rgba(249,115,22,0.32)]"
              initial={{ width: 0 }}
              animate={{
                width: `${waiting ? 100 : Math.max(progress.percent * 100, 2)}%`,
              }}
              transition={{ duration: 0.35, ease: "easeOut" }}
            >
              <span
                aria-hidden="true"
                className="progress-bar-sheen absolute inset-y-0 w-24 rounded-full"
              />
            </motion.div>
          </div>

          <div hidden={waiting} className="mt-6 grid gap-4 sm:grid-cols-4">
            <StatCard
              label="Speed"
              value={
                progress.speed_bytes_per_sec
                  ? `${formatBytes(progress.speed_bytes_per_sec, powerUserMode ? 2 : 1)}/s`
                  : "Waiting"
              }
            />
            <StatCard
              label="Elapsed"
              value={formatDuration(progress.elapsed_secs, powerUserMode)}
            />
            <StatCard
              label="ETA"
              value={
                progress.eta_secs
                  ? formatDuration(progress.eta_secs, powerUserMode)
                  : "Unknown"
              }
            />
            <StatCard
              label="Mode"
              value={
                progress.phase === "verify"
                  ? "Full compare"
                  : commandPreview.split(" ")[0]
              }
            />
          </div>
        </div>

        <DetailsPanel
          title="Live log"
          open={showLogs}
          onToggle={onToggleLogs}
          lines={deferredLogLines}
          footer={commandPreview}
        />

        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={onRequestStop}
            disabled={stopping}
            className="inline-flex items-center gap-2 rounded-full border border-rose-300/20 bg-rose-400/10 px-6 py-3 text-sm font-semibold text-rose-100 transition hover:bg-rose-400/16 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <HiXCircle className="size-4" />
            {stopping ? "Stopping…" : "Stop run"}
          </button>
        </div>
      </div>
    </motion.section>
  );
});

const ResultScreen = memo(function ResultScreen({
  operation,
  result,
  commandPreview,
  showLogs,
  savingReport,
  savedReportPath,
  powerUserMode,
  showExactByteValues,
  onToggleLogs,
  onSaveReport,
  onReset,
}: {
  operation: Operation;
  result: CloneResult;
  commandPreview: string;
  showLogs: boolean;
  savingReport: boolean;
  savedReportPath: string | null;
  powerUserMode: boolean;
  showExactByteValues: boolean;
  onToggleLogs: () => void;
  onSaveReport: () => void;
  onReset: () => void;
}) {
  const deferredLogLines = useDeferredValue(
    showLogs ? result.raw_output : EMPTY_LOG_LINES,
  );

  return (
    <motion.section
      key="result"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -12 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="w-full max-w-4xl"
    >
      <div className="rounded-[2rem] bg-transparent p-8">
        <div className="text-center">
          <div
            className={clsx(
              "mx-auto flex size-18 items-center justify-center rounded-full border bg-white/6 shadow-[0_12px_36px_rgba(0,0,0,0.18)]",
              result.success
                ? "border-emerald-400/20 text-emerald-300"
                : "border-rose-400/20 text-rose-300",
            )}
          >
            {result.success ? (
              <HiCheckCircle className="size-8" />
            ) : (
              <HiXCircle className="size-8" />
            )}
          </div>
          <h2 className="mt-6 text-4xl font-semibold tracking-tight text-white">
            {result.success
              ? result.verify_completed
                ? labels[operation] + " verified"
                : labels[operation] + " complete"
              : result.phase === "verify"
                ? "Verification failed"
                : labels[operation] + " failed"}
          </h2>
          <p className="mt-3 text-base text-slate-300">
            {result.final_message}
          </p>
          <p className="mt-3 break-all font-mono text-sm text-slate-400">
            {commandPreview}
          </p>
        </div>

        <div
          hidden={
            ["signatures", "health"].includes(operation) ||
            commandPreview.startsWith("blkdiscard")
          }
          className="mt-8 grid gap-4 sm:grid-cols-3"
        >
          <StatCard
            label="Processed"
            value={formatAmount(result.bytes_copied, showExactByteValues)}
          />
          <StatCard
            label="Elapsed"
            value={formatDuration(result.elapsed_secs, powerUserMode)}
          />
          <StatCard
            label={
              result.phase === "verify" ? "Overall speed" : "Average speed"
            }
            value={
              result.average_speed
                ? `${formatBytes(result.average_speed, powerUserMode ? 2 : 1)}/s`
                : "Unknown"
            }
          />
        </div>

        {result.verify_requested && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <StatCard
              label="Verification"
              value={
                result.verify_completed
                  ? "Passed"
                  : result.phase === "verify"
                    ? "Failed"
                    : "Not run"
              }
            />
            <StatCard
              label="Final phase"
              value={
                result.phase === "verify" ? "Verification" : labels[operation]
              }
            />
          </div>
        )}

        <DetailsPanel
          title="Run details"
          open={showLogs}
          onToggle={onToggleLogs}
          lines={deferredLogLines}
          footer={commandPreview}
        />

        <div className="mt-8 flex justify-center">
          <div className="flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={onSaveReport}
              disabled={savingReport}
              className="inline-flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-400/10 px-6 py-3 text-sm font-semibold text-emerald-100 transition hover:bg-emerald-400/16 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <HiDocumentArrowDown className="size-4" />
              {savingReport ? "Saving…" : "Save report"}
            </button>
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/8 px-6 py-3 text-sm font-semibold text-white transition hover:border-emerald-300/30 hover:bg-white/12"
            >
              <HiArrowPath className="size-4" />
              Start over
            </button>
          </div>
        </div>

        {savedReportPath && (
          <p className="mt-4 text-center text-sm text-slate-300">
            Report saved to {savedReportPath}
          </p>
        )}
      </div>
    </motion.section>
  );
});

function SettingsModal({
  appVersion,
  runtimeStatus,
  settings,
  onClose,
  onSettingsChange,
}: {
  appVersion: string;
  runtimeStatus: RuntimeStatus | null;
  settings: AppSettings;
  onClose: () => void;
  onSettingsChange: (value: AppSettings) => void;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("general");

  useEffect(() => {
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [onClose]);

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.98 }}
        transition={{ duration: 0.18, ease: "easeOut" }}
        className="w-full max-w-3xl rounded-[1.75rem] border border-white/10 bg-[#2a2f36] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.42)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-emerald-300/80">
              Preferences
            </p>
            <h3 className="mt-2 text-2xl font-semibold text-white">Settings</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center rounded-xl border border-white/8 bg-white/6 p-2 text-slate-200 transition hover:bg-white/10"
            aria-label="Close settings"
          >
            <HiXCircle className="size-5" />
          </button>
        </div>

        <div className="mt-6 grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
          <div className="space-y-2 rounded-[1.5rem] border border-white/8 bg-white/5 p-3">
            <SettingsTabButton
              active={activeTab === "general"}
              title="General"
              description="Default workflow and visuals."
              onClick={() => setActiveTab("general")}
            />
            <SettingsTabButton
              active={activeTab === "safety"}
              title="Safety"
              description="Guardrails before a clone starts."
              onClick={() => setActiveTab("safety")}
            />
            <SettingsTabButton
              active={activeTab === "advanced"}
              title="Advanced"
              description="Precision, diagnostics, and default detail density."
              onClick={() => setActiveTab("advanced")}
            />
          </div>

          <div className="space-y-4">
            {activeTab === "general" && (
              <>
                <SettingToggle
                  title="Enable verification by default"
                  description="Use the Verify after writing option as the default for new runs."
                  checked={settings.defaultVerifyAfterClone}
                  onChange={(value) =>
                    onSettingsChange({
                      ...settings,
                      defaultVerifyAfterClone: value,
                    })
                  }
                />
                <SettingToggle
                  title="Animate progress"
                  description="Show a moving highlight on the progress bar."
                  checked={settings.backgroundMotionEnabled}
                  onChange={(value) =>
                    onSettingsChange({
                      ...settings,
                      backgroundMotionEnabled: value,
                    })
                  }
                />
              </>
            )}

            {activeTab === "safety" && (
              <>
                <p className="text-slate-300">
                  The backend blocks mounted, active and system drives,
                  undersized targets and same-drive copies. Writes to a drive
                  require its exact path. These checks are always on.
                </p>
              </>
            )}

            {activeTab === "advanced" && (
              <>
                <SettingToggle
                  title="Power user mode"
                  description="Show denser, more precise progress and result details without changing clone behavior."
                  checked={settings.powerUserMode}
                  onChange={(value) =>
                    onSettingsChange({
                      ...settings,
                      powerUserMode: value,
                    })
                  }
                />
                <SettingToggle
                  title="Expand live log by default"
                  description="Open the live log automatically when a clone or verification run begins."
                  checked={settings.expandLiveLogByDefault}
                  onChange={(value) =>
                    onSettingsChange({
                      ...settings,
                      expandLiveLogByDefault: value,
                    })
                  }
                />
                <SettingToggle
                  title="Expand run details by default"
                  description="Open the result details automatically after a run finishes."
                  checked={settings.expandRunDetailsByDefault}
                  onChange={(value) =>
                    onSettingsChange({
                      ...settings,
                      expandRunDetailsByDefault: value,
                    })
                  }
                />
                <SettingToggle
                  title="Show exact byte values"
                  description="Display exact byte counts alongside human-readable sizes. Power user mode always enables this."
                  checked={
                    settings.powerUserMode || settings.showExactByteValues
                  }
                  disabled={settings.powerUserMode}
                  onChange={(value) =>
                    onSettingsChange({
                      ...settings,
                      showExactByteValues: value,
                    })
                  }
                />
                <SettingToggle
                  title="Show warning diagnostics"
                  description="Include warning codes, severities, and mounted partition paths in the warnings panel. Power user mode always enables this."
                  checked={
                    settings.powerUserMode || settings.showWarningDiagnostics
                  }
                  disabled={settings.powerUserMode}
                  onChange={(value) =>
                    onSettingsChange({
                      ...settings,
                      showWarningDiagnostics: value,
                    })
                  }
                />
              </>
            )}
          </div>
        </div>

        <div className="mt-6 rounded-2xl border border-white/8 bg-white/5 px-4 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-400">
            App info
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <InfoRow label="Version" value={appVersion} />
            <InfoRow label="Mode" value={runtimeStatus?.mode ?? "unknown"} />
            <InfoRow
              label="Privileges"
              value={
                runtimeStatus?.mode === "fake"
                  ? "simulation"
                  : runtimeStatus?.is_root
                    ? "root"
                    : "user"
              }
            />
            <InfoRow
              label="Tools"
              value={
                runtimeStatus
                  ? `${runtimeStatus.has_lsblk ? "lsblk" : "no lsblk"} / ${runtimeStatus.has_dd ? "dd" : "no dd"}`
                  : "checking"
              }
            />
          </div>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

function SettingsTabButton({
  active,
  title,
  description,
  onClick,
}: {
  active: boolean;
  title: string;
  description: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "flex w-full flex-col rounded-2xl border px-4 py-3 text-left transition",
        active
          ? "border-emerald-300/18 bg-emerald-400/10 text-white"
          : "border-white/6 bg-transparent text-slate-300 hover:bg-white/6",
      )}
    >
      <span className="font-medium">{title}</span>
      <span className="mt-1 text-sm text-slate-400">{description}</span>
    </button>
  );
}

function SettingToggle({
  title,
  description,
  checked,
  disabled = false,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label
      className={clsx(
        "flex items-start justify-between gap-4 rounded-2xl border border-white/8 bg-white/5 px-4 py-4",
        disabled && "opacity-70",
      )}
    >
      <div>
        <p className="font-medium text-white">{title}</p>
        <p className="mt-1 text-sm text-slate-400">{description}</p>
      </div>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 size-4 rounded border-white/15 bg-[#2d3138] accent-emerald-500 disabled:cursor-not-allowed"
      />
    </label>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-white/6 bg-black/10 px-3 py-3">
      <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-500">
        {label}
      </p>
      <p className="mt-2 text-sm font-medium text-slate-200">{value}</p>
    </div>
  );
}

function DeviceSelect({
  label,
  value,
  onChange,
  devices,
  selectedDevice,
  showExactByteValues,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  devices: DiskDevice[];
  selectedDevice: DiskDevice | null;
  showExactByteValues: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handlePointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative block">
      <span className="sr-only">{label}</span>
      <motion.button
        type="button"
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            setOpen((current) => !current);
          }
        }}
        className="flex w-full items-center justify-between rounded-full border border-white/8 bg-[#2d3138] px-5 py-4 text-left shadow-[0_10px_28px_rgba(0,0,0,0.16)] transition hover:border-emerald-300/20 hover:bg-[#343942]"
        aria-expanded={open}
        aria-haspopup="listbox"
        whileHover={{ y: -1 }}
        whileTap={{ scale: 0.995 }}
      >
        <span className="truncate text-base font-medium text-slate-200">
          {selectedDevice ? selectDeviceLabel(selectedDevice) : label}
        </span>
        <HiChevronDown
          className={clsx(
            "size-5 text-slate-400 transition",
            open && "rotate-180",
          )}
        />
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
            className="absolute bottom-full left-0 right-0 z-20 mb-3 overflow-hidden rounded-[1.5rem] border border-white/8 bg-[#2a2f36] shadow-[0_24px_50px_rgba(15,23,42,0.45)] backdrop-blur"
          >
            <div
              className="max-h-80 overflow-auto p-2"
              role="listbox"
              aria-label={label}
            >
              {!devices.length && <p className="p-3">No drives detected</p>}
              {devices.map((device) => {
                const selected = device.path === value;
                return (
                  <button
                    key={device.path}
                    type="button"
                    onClick={() => {
                      onChange(device.path);
                      setOpen(false);
                    }}
                    className={clsx(
                      "mb-2 flex w-full items-start justify-between rounded-2xl px-4 py-3 text-left last:mb-0 transition",
                      selected
                        ? "border border-emerald-300/16 bg-emerald-400/10"
                        : "bg-transparent hover:bg-white/6",
                    )}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">
                        {device.path}
                      </p>
                      <p className="mt-1 truncate text-sm text-slate-400">
                        {device.model ?? "Unknown model"}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <span className="rounded-full bg-white/8 px-2.5 py-1 text-[11px] font-semibold text-slate-300">
                          {formatAmount(device.size_bytes, showExactByteValues)}
                        </span>
                        {device.transport && (
                          <span className="rounded-full border border-white/8 px-2.5 py-1 text-[11px] text-slate-300">
                            {device.transport}
                          </span>
                        )}
                        {device.removable && (
                          <span className="rounded-full border border-amber-400/20 bg-amber-400/10 px-2.5 py-1 text-[11px] text-amber-200">
                            removable
                          </span>
                        )}
                        {device.mounted_partitions.length > 0 && (
                          <span className="rounded-full border border-rose-400/20 bg-rose-400/10 px-2.5 py-1 text-[11px] text-rose-200">
                            {device.mounted_partitions.length} mounted
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="ml-4 mt-1 flex size-6 items-center justify-center">
                      {selected && (
                        <HiCheck className="size-5 text-emerald-300" />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function WarningsPanel({
  warnings,
  source,
  target,
  showDiagnostics,
}: {
  warnings: WarningItem[];
  source: DiskDevice | null;
  target: DiskDevice | null;
  showDiagnostics: boolean;
}) {
  if (warnings.length === 0) {
    return (
      <div
        aria-hidden="true"
        className="mx-auto max-w-4xl rounded-2xl border border-transparent bg-transparent px-5 py-4 opacity-0"
      >
        <div className="min-h-[108px]" />
      </div>
    );
  }

  return (
    <div className="mx-auto mt-10 max-w-4xl rounded-2xl border border-white/8 bg-[linear-gradient(180deg,rgba(255,255,255,0.055),rgba(255,255,255,0.03))] px-5 py-4 shadow-[0_10px_30px_rgba(0,0,0,0.14)]">
      <div className="flex items-center justify-center gap-2 font-semibold text-amber-200">
        <HiInformationCircle className="size-5" />
        Review warnings
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {warnings.map((warning) => (
          <div
            key={warning.code}
            className={clsx(
              "rounded-2xl border px-4 py-3 text-sm",
              warning.severity === "Danger"
                ? "border-rose-400/25 bg-rose-400/10 text-rose-100"
                : warning.severity === "Warning"
                  ? "border-amber-400/20 bg-amber-400/10 text-amber-100"
                  : "border-cyan-400/20 bg-cyan-400/10 text-cyan-100",
            )}
          >
            <p>{warning.message}</p>
            {showDiagnostics && (
              <div className="mt-3 space-y-2 text-xs">
                <div className="flex flex-wrap gap-2">
                  <span className="rounded-full border border-current/20 bg-black/10 px-2.5 py-1 font-semibold">
                    {warning.severity}
                  </span>
                  <span className="rounded-full border border-current/20 bg-black/10 px-2.5 py-1 font-mono">
                    {warning.code}
                  </span>
                </div>
                {warning.code === "source-mounted" && source && (
                  <p className="opacity-80">
                    Mounted partitions: {formatMountedPartitionSummary(source)}
                  </p>
                )}
                {warning.code === "target-mounted" && target && (
                  <p className="opacity-80">
                    Mounted partitions: {formatMountedPartitionSummary(target)}
                  </p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const StatCard = memo(function StatCard({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-[1.25rem] border border-white/7 bg-[linear-gradient(180deg,rgba(255,255,255,0.06),rgba(255,255,255,0.03))] px-4 py-4 shadow-[0_10px_24px_rgba(0,0,0,0.14)]">
      <p className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
        {label}
      </p>
      <p className="mt-2 text-lg font-semibold text-white">{value}</p>
    </div>
  );
});

const DetailsPanel = memo(function DetailsPanel({
  title,
  open,
  onToggle,
  lines,
  footer,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  lines: string[];
  footer: string;
}) {
  return (
    <div className="mt-8 rounded-[1.5rem] border border-white/7 bg-[linear-gradient(180deg,rgba(255,255,255,0.06),rgba(255,255,255,0.03))] shadow-[0_10px_24px_rgba(0,0,0,0.14)]">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-5 py-4 text-left"
      >
        <span className="text-sm font-semibold uppercase tracking-[0.24em] text-slate-400">
          {title}
        </span>
        <span className="text-sm text-slate-300">{open ? "Hide" : "Show"}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="border-t border-white/10 px-5 py-4">
              {footer && (
                <div className="mb-4 rounded-2xl border border-white/8 bg-white/5 px-4 py-3 font-mono text-xs text-slate-300">
                  {footer}
                </div>
              )}
              <div className="max-h-60 overflow-auto rounded-2xl bg-black/30 p-4 font-mono text-xs leading-6 text-slate-300">
                {lines.length === 0 ? (
                  <p className="text-slate-500">No output yet.</p>
                ) : (
                  lines.map((line, index) => (
                    <p key={`${line}-${index}`}>{line}</p>
                  ))
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
});

function loadSettings(): AppSettings {
  const withLegacyFallback = (partial?: Partial<AppSettings>) => {
    const nextSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...(partial ?? {}),
    };

    const legacyVerify = window.localStorage.getItem(
      VERIFY_DEFAULT_STORAGE_KEY,
    );
    const legacyBackground = window.localStorage.getItem(
      BACKGROUND_MOTION_STORAGE_KEY,
    );

    if (
      partial?.defaultVerifyAfterClone === undefined &&
      legacyVerify !== null
    ) {
      nextSettings.defaultVerifyAfterClone = legacyVerify === "true";
    }
    if (
      partial?.backgroundMotionEnabled === undefined &&
      legacyBackground !== null
    ) {
      nextSettings.backgroundMotionEnabled = legacyBackground === "true";
    }

    return nextSettings;
  };

  const rawSettings = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
  if (!rawSettings) {
    return withLegacyFallback();
  }

  try {
    const parsed = JSON.parse(rawSettings) as Partial<AppSettings>;
    return withLegacyFallback(parsed);
  } catch {
    return withLegacyFallback();
  }
}

function formatBytes(bytes: number, decimals = 1) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  if (bytes <= 0) return "0 B";

  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return unitIndex === 0
    ? `${value} ${units[unitIndex]}`
    : `${value.toFixed(decimals)} ${units[unitIndex]}`;
}

function formatPercent(percent: number, precise: boolean) {
  const clamped = Math.max(0, Math.min(percent, 1)) * 100;
  return clamped.toFixed(precise ? 3 : 1);
}

function formatAmount(bytes: number, showExactBytes: boolean) {
  if (!showExactBytes) {
    return formatBytes(bytes);
  }

  return `${formatBytes(bytes, 2)} (${bytes.toLocaleString()} bytes)`;
}

function selectDeviceLabel(device: DiskDevice) {
  return `${device.path} · ${device.size_human}`;
}

function formatMountedPartitionSummary(device: DiskDevice) {
  if (device.mounted_partitions.length === 0) {
    return "none";
  }

  return device.mounted_partitions
    .map((partition) =>
      partition.mountpoint
        ? `${partition.path} at ${partition.mountpoint}`
        : partition.path,
    )
    .join(", ");
}

function formatDuration(totalSeconds: number, precise: boolean) {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);

  if (hours > 0) {
    const base = `${hours.toString().padStart(2, "0")}:${minutes
      .toString()
      .padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;
    return precise ? `${base} (${totalSeconds.toFixed(1)}s)` : base;
  }

  const base = `${minutes.toString().padStart(2, "0")}:${seconds
    .toString()
    .padStart(2, "0")}`;
  return precise ? `${base} (${totalSeconds.toFixed(1)}s)` : base;
}
