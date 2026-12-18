import { tauriInvoke } from "./adb";

export type IosToolStatus = {
  name: string;
  present: boolean;
  version?: string | null;
  error?: string | null;
};

export type IosBackendStatus = {
  ready: boolean;
  tools: IosToolStatus[];
};

export type IosDeviceReadiness = {
  connected: boolean;
  unlocked: boolean;
  trusted: boolean;
  paired: boolean;
  passcode_required: boolean;
  trust_prompt_pending: boolean;
  pair_record_missing: boolean;
};

export type IosDevice = {
  udid: string;
  ecid?: string | null;
  name?: string | null;
  model_identifier?: string | null;
  product_type?: string | null;
  ios_version?: string | null;
  mode?: "normal" | "recovery" | "dfu" | "unknown" | string;
  state: "ready" | "locked" | "not_trusted" | "pair_record_missing" | "connection_error" | "unknown_error" | string;
  readiness: IosDeviceReadiness;
  detail?: string | null;
};

export type IosScanResult = {
  devices: IosDevice[];
  error?: string | null;
  raw_list_output?: string | null;
};

export type IosPairResult = {
  ok: boolean;
  state: string;
  detail?: string | null;
};

export type IosFirmwareStage = {
  stage: string;
  message: string;
};

export type IosFirmwareArtifact = {
  source: string;
  identifier: string;
  version: string;
  buildid: string;
  signed: boolean;
  url: string;
  sha256?: string | null;
  file_size_bytes?: number | null;
  local_path?: string | null;
  cached: boolean;
};

export type IosFirmwarePreflightCheck = {
  key: string;
  label: string;
  ok: boolean;
  severity: "blocking" | "warning" | string;
  detail: string;
};

export type IosFirmwarePreflight = {
  ok: boolean;
  blocking_reason?: string | null;
  checks: IosFirmwarePreflightCheck[];
  operator_notes: string[];
};

export type IosFirmwarePrepareResult = {
  ok: boolean;
  detail?: string | null;
  preflight: IosFirmwarePreflight;
  artifact?: IosFirmwareArtifact | null;
};

export type IosFirmwareArtifactPrepareResult = {
  ok: boolean;
  state: string;
  detail?: string | null;
  artifact?: IosFirmwareArtifact | null;
  stages: IosFirmwareStage[];
};

export type IosFirmwareResult = {
  ok: boolean;
  operation: "update" | "restore" | string;
  state: string;
  outcome_code: string;
  detail?: string | null;
  recovery_guidance?: string | null;
  last_stage?: string | null;
  preflight?: IosFirmwarePreflight | null;
  artifact?: IosFirmwareArtifact | null;
  stages: IosFirmwareStage[];
  raw_output?: string | null;
};

export type IosBackupResult = {
  ok: boolean;
  state: string;
  detail?: string | null;
  backup_path?: string | null;
  metadata_path?: string | null;
  stages: IosFirmwareStage[];
  raw_output?: string | null;
};

export type IosRestoreResult = {
  ok: boolean;
  state: string;
  detail?: string | null;
  backup_path?: string | null;
  stages: IosFirmwareStage[];
  raw_output?: string | null;
};

export function createMockIosBackendStatus(): IosBackendStatus {
  return {
    ready: true,
    tools: [
      { name: "usbmuxd", present: true, version: "mock-1.0" },
      { name: "idevice_id", present: true, version: "mock-1.0" },
      { name: "ideviceinfo", present: true, version: "mock-1.0" },
      { name: "idevicebackup2", present: true, version: "mock-1.0" },
      { name: "idevicerestore", present: true, version: "mock-1.0" },
      { name: "irecovery", present: true, version: "mock-1.0" }
    ]
  };
}

export function createMockIosScanResult(): IosScanResult {
  return {
    devices: [
      {
        udid: "00008020-MOCKREADY",
        ecid: null,
        name: "Mock iPhone Ready",
        model_identifier: "D33pAP",
        product_type: "iPhone13,2",
        ios_version: "18.2",
        mode: "normal",
        state: "ready",
        readiness: {
          connected: true,
          unlocked: true,
          trusted: true,
          paired: true,
          passcode_required: false,
          trust_prompt_pending: false,
          pair_record_missing: false
        }
      },
      {
        udid: "00008020-MOCKLOCK",
        ecid: null,
        name: "Mock iPhone Locked",
        model_identifier: "D79AP",
        product_type: "iPhone12,1",
        ios_version: "17.6",
        mode: "normal",
        state: "locked",
        readiness: {
          connected: true,
          unlocked: false,
          trusted: false,
          paired: false,
          passcode_required: true,
          trust_prompt_pending: true,
          pair_record_missing: false
        },
        detail: "Device is locked. Unlock and tap Trust."
      }
    ],
    raw_list_output: "00008020-MOCKREADY\n00008020-MOCKLOCK\n"
  };
}

export async function iosBackendStatus(): Promise<IosBackendStatus> {
  return await tauriInvoke<IosBackendStatus>("ios_backend_status");
}

export async function iosScan(): Promise<IosScanResult> {
  try {
    return await tauriInvoke<IosScanResult>("ios_scan");
  } catch (e: unknown) {
    return { devices: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export async function iosPair(udid: string): Promise<IosPairResult> {
  return await tauriInvoke<IosPairResult>("ios_pair", { udid });
}

export async function iosFirmwareUpdate(udid: string): Promise<IosFirmwareResult> {
  return await tauriInvoke<IosFirmwareResult>("ios_firmware_update", { udid });
}

export async function iosFirmwareRestore(udid: string): Promise<IosFirmwareResult> {
  return await tauriInvoke<IosFirmwareResult>("ios_firmware_restore", { udid });
}

export async function iosFirmwareRestorePreflight(udid: string): Promise<IosFirmwarePrepareResult> {
  return await tauriInvoke<IosFirmwarePrepareResult>("ios_firmware_restore_preflight", { udid });
}

export async function iosFirmwarePrepareArtifact(udid: string): Promise<IosFirmwareArtifactPrepareResult> {
  return await tauriInvoke<IosFirmwareArtifactPrepareResult>("ios_firmware_prepare_artifact", { udid });
}

export async function iosBackupToDisk(udid: string, outputRoot: string, encrypted = true, password?: string): Promise<IosBackupResult> {
  return await tauriInvoke<IosBackupResult>("ios_backup_to_disk", { udid, outputRoot, encrypted, password });
}

export async function iosRestoreFromBackup(udid: string, backupPath: string, password?: string): Promise<IosRestoreResult> {
  return await tauriInvoke<IosRestoreResult>("ios_restore_from_backup", { udid, backupPath, password });
}

export interface IOSBackend {
  detectDevices: () => Promise<IosScanResult>;
  getBackendStatus: () => Promise<IosBackendStatus>;
  pair: (udid: string) => Promise<IosPairResult>;
  updateFirmware: (udid: string) => Promise<IosFirmwareResult>;
  restoreFirmwarePreflight: (udid: string) => Promise<IosFirmwarePrepareResult>;
  prepareRestoreArtifact: (udid: string) => Promise<IosFirmwareArtifactPrepareResult>;
  restoreFirmware: (udid: string) => Promise<IosFirmwareResult>;
  backupToDisk: (udid: string, outputRoot: string, encrypted: boolean, password?: string) => Promise<IosBackupResult>;
  restoreFromBackup: (udid: string, backupPath: string, password?: string) => Promise<IosRestoreResult>;
}

export class TauriIOSBackend implements IOSBackend {
  async detectDevices(): Promise<IosScanResult> {
    return await iosScan();
  }

  async getBackendStatus(): Promise<IosBackendStatus> {
    return await iosBackendStatus();
  }

  async pair(udid: string): Promise<IosPairResult> {
    return await iosPair(udid);
  }

  async updateFirmware(udid: string): Promise<IosFirmwareResult> {
    return await iosFirmwareUpdate(udid);
  }

  async restoreFirmwarePreflight(udid: string): Promise<IosFirmwarePrepareResult> {
    return await iosFirmwareRestorePreflight(udid);
  }

  async prepareRestoreArtifact(udid: string): Promise<IosFirmwareArtifactPrepareResult> {
    return await iosFirmwarePrepareArtifact(udid);
  }

  async restoreFirmware(udid: string): Promise<IosFirmwareResult> {
    return await iosFirmwareRestore(udid);
  }

  async backupToDisk(udid: string, outputRoot: string, encrypted: boolean, password?: string): Promise<IosBackupResult> {
    return await iosBackupToDisk(udid, outputRoot, encrypted, password);
  }

  async restoreFromBackup(udid: string, backupPath: string, password?: string): Promise<IosRestoreResult> {
    return await iosRestoreFromBackup(udid, backupPath, password);
  }
}
