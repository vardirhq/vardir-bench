import type { ModuleResult, TransferModuleKey } from "../model/types";
import { joinPath, readTextFile, writeTextFile } from "../native/fs";
import {
  adbRunAsCat,
  helperExportContacts,
  helperExportSms,
  helperHealthCheck,
  helperImportContacts,
  helperImportSms,
  SOURCE_HELPER_LOCAL_PORT,
  TARGET_HELPER_LOCAL_PORT
} from "../native/helper";
import type { TransferModuleProgressPatch, TransferTickPayload } from "./engineTypes";

type ContactsSmsSpec = {
  key: "contacts" | "sms";
  label: string;
};

type RunContactsSmsModuleParams = {
  mod: ContactsSmsSpec;
  sourceId: string;
  targetId: string;
  isDiskTarget: boolean;
  isFileSource: boolean;
  outDir: string | null;
  effectiveRestoreDir: string | null;
  sourceHelperReady: boolean;
  targetHelperReady: boolean;
  baseOverall: number;
  moduleChunk: number;
  setModuleProgress: (key: TransferModuleKey, patch: TransferModuleProgressPatch) => void;
  tick: (payload: TransferTickPayload) => void;
  recordModule: (key: ModuleResult["key"], label: string, status: ModuleResult["status"], details: string, counts?: ModuleResult["counts"]) => void;
  abortIfNeeded: () => void;
};

export async function runContactsSmsModule(params: RunContactsSmsModuleParams): Promise<void> {
  const {
    mod,
    sourceId,
    targetId,
    isDiskTarget,
    isFileSource,
    outDir,
    effectiveRestoreDir,
    sourceHelperReady,
    targetHelperReady,
    baseOverall,
    moduleChunk,
    setModuleProgress,
    tick,
    recordModule,
    abortIfNeeded
  } = params;

  if (mod.key === "contacts") {
    tick({ overall: baseOverall + moduleChunk * 0.15, phaseLabel: mod.label, phaseProgress: 0.2, message: "Reading contacts from source..." });
    setModuleProgress(mod.key, { current: "Reading from source..." });

    let contactsJsonText: string;
    if (sourceId.startsWith("adb:")) {
      if (!sourceHelperReady) throw new Error("Source helper app is not ready.");
      const h = await helperHealthCheck(SOURCE_HELPER_LOCAL_PORT);
      if (!h.ok) throw new Error("Source helper API not reachable. Go back and re-run helper setup (service + port forward).");
      const exp = await helperExportContacts(SOURCE_HELPER_LOCAL_PORT);
      if (!exp.ok || !exp.runAsPath) throw new Error(exp.error ?? "Export contacts failed.");
      if (typeof exp.count === "number") setModuleProgress(mod.key, { total: exp.count, note: `Found ${exp.count.toLocaleString()} contacts` });
      contactsJsonText = await adbRunAsCat(sourceId, exp.runAsPath);
    } else if (isFileSource) {
      const p = joinPath(effectiveRestoreDir!, "contacts.json");
      contactsJsonText = await readTextFile(p);
    } else {
      throw new Error("Contacts transfer requires an Android source or backup folder source.");
    }

    abortIfNeeded();
    tick({ overall: baseOverall + moduleChunk * 0.55, phaseLabel: mod.label, phaseProgress: 0.65, message: "Writing contacts to target..." });
    setModuleProgress(mod.key, { current: "Writing to target..." });

    if (targetId.startsWith("adb:")) {
      if (!targetHelperReady) throw new Error("Target helper app is not ready.");
      const h = await helperHealthCheck(TARGET_HELPER_LOCAL_PORT);
      if (!h.ok) throw new Error("Target helper API not reachable. Go back and re-run helper setup (service + port forward).");
      const imp = await helperImportContacts(TARGET_HELPER_LOCAL_PORT, contactsJsonText);
      if (!imp.ok) throw new Error(imp.error ?? "Import contacts failed.");
      setModuleProgress(mod.key, { done: (imp.inserted ?? 0) + (imp.skipped ?? 0) });
      recordModule(mod.key, mod.label, "transferred", `Inserted ${imp.inserted ?? "?"}, skipped ${imp.skipped ?? "?"}.`, {
        transferred: imp.inserted ?? 0,
        skipped: imp.skipped ?? 0
      });
      tick({
        overall: baseOverall + moduleChunk * 0.9,
        phaseLabel: mod.label,
        phaseProgress: 0.95,
        message: `Imported contacts (inserted ${imp.inserted ?? "?"}, skipped ${imp.skipped ?? "?"}).`
      });
      return;
    }

    if (isDiskTarget) {
      const outPath = joinPath(outDir!, "contacts.json");
      await writeTextFile(outPath, contactsJsonText);
      setModuleProgress(mod.key, { done: 1, total: 1 });
      recordModule(mod.key, mod.label, "transferred", `Saved to ${outPath}.`, { transferred: 1 });
      tick({ overall: baseOverall + moduleChunk * 0.9, phaseLabel: mod.label, phaseProgress: 0.95, message: `Saved contacts to ${outPath}.` });
      return;
    }

    throw new Error("Contacts target must be an Android phone or backup folder.");
  }

  if (sourceId.startsWith("adb:") && isDiskTarget) {
    tick({ overall: baseOverall + moduleChunk * 0.25, phaseLabel: mod.label, phaseProgress: 0.3, message: "Exporting SMS from source..." });
    setModuleProgress(mod.key, { current: "Exporting from source..." });
    if (!sourceHelperReady) throw new Error("Source helper app is not ready.");
    const h = await helperHealthCheck(SOURCE_HELPER_LOCAL_PORT);
    if (!h.ok) throw new Error("Source helper API not reachable. Go back and re-run helper setup (service + port forward).");
    const exp = await helperExportSms(SOURCE_HELPER_LOCAL_PORT);
    if (!exp.ok || !exp.runAsPath) throw new Error(exp.error ?? "Export SMS failed.");
    if (typeof exp.count === "number") setModuleProgress(mod.key, { total: exp.count, note: `Found ${exp.count.toLocaleString()} messages` });
    const smsJson = await adbRunAsCat(sourceId, exp.runAsPath);
    const outPath = joinPath(outDir!, "sms.json");
    await writeTextFile(outPath, smsJson);
    setModuleProgress(mod.key, { done: exp.count ?? 1, current: null });
    recordModule(mod.key, mod.label, "transferred", `Saved to ${outPath}.`, { transferred: exp.count ?? 0 });
    tick({ overall: baseOverall + moduleChunk * 0.9, phaseLabel: mod.label, phaseProgress: 0.95, message: `Saved SMS to ${outPath}.` });
    return;
  }

  if (sourceId.startsWith("adb:") && targetId.startsWith("adb:")) {
    tick({ overall: baseOverall + moduleChunk * 0.22, phaseLabel: mod.label, phaseProgress: 0.28, message: "Exporting SMS from source..." });
    setModuleProgress(mod.key, { current: "Exporting from source..." });
    if (!sourceHelperReady) throw new Error("Source helper app is not ready.");
    if (!targetHelperReady) throw new Error("Target helper app is not ready.");
    const hs = await helperHealthCheck(SOURCE_HELPER_LOCAL_PORT);
    if (!hs.ok) throw new Error("Source helper API not reachable. Re-run source helper setup.");
    const ht = await helperHealthCheck(TARGET_HELPER_LOCAL_PORT);
    if (!ht.ok) throw new Error("Target helper API not reachable. Re-run target helper setup.");

    const exp = await helperExportSms(SOURCE_HELPER_LOCAL_PORT);
    if (!exp.ok || !exp.runAsPath) throw new Error(exp.error ?? "Export SMS failed.");
    const smsJson = await adbRunAsCat(sourceId, exp.runAsPath);

    tick({ overall: baseOverall + moduleChunk * 0.62, phaseLabel: mod.label, phaseProgress: 0.7, message: "Importing SMS to target..." });
    setModuleProgress(mod.key, { current: "Importing to target...", total: exp.count ?? null });
    const imp = await helperImportSms(TARGET_HELPER_LOCAL_PORT, smsJson);
    if (!imp.ok) throw new Error(imp.error ?? "Import SMS failed.");

    const done = (imp.inserted ?? 0) + (imp.skipped ?? 0);
    setModuleProgress(mod.key, { done, current: null });
    recordModule(mod.key, mod.label, "transferred", `Inserted ${imp.inserted ?? "?"}, skipped ${imp.skipped ?? "?"}.`, {
      transferred: imp.inserted ?? 0,
      skipped: imp.skipped ?? 0
    });
    return;
  }

  if (isFileSource && targetId.startsWith("adb:")) {
    tick({ overall: baseOverall + moduleChunk * 0.5, phaseLabel: mod.label, phaseProgress: 0.62, message: "Importing SMS from backup folder..." });
    setModuleProgress(mod.key, { current: "Reading backup JSON..." });
    if (!targetHelperReady) throw new Error("Target helper app is not ready.");
    const ht = await helperHealthCheck(TARGET_HELPER_LOCAL_PORT);
    if (!ht.ok) throw new Error("Target helper API not reachable. Re-run target helper setup.");

    const smsPath = joinPath(effectiveRestoreDir!, "sms.json");
    const smsJson = await readTextFile(smsPath);
    const imp = await helperImportSms(TARGET_HELPER_LOCAL_PORT, smsJson);
    if (!imp.ok) throw new Error(imp.error ?? "Import SMS failed.");

    const done = (imp.inserted ?? 0) + (imp.skipped ?? 0);
    setModuleProgress(mod.key, { done, current: null });
    recordModule(mod.key, mod.label, "transferred", `Inserted ${imp.inserted ?? "?"}, skipped ${imp.skipped ?? "?"}.`, {
      transferred: imp.inserted ?? 0,
      skipped: imp.skipped ?? 0
    });
    return;
  }

  recordModule(mod.key, mod.label, "skipped", "SMS backup/restore currently supported only for Phone -> Disk.");
}
