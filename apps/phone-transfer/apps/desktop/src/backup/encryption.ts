import { joinPath, listFilesRecursive, mkdirAll, pathExists, readBytes, readTextFile, removeFile, writeBytes, writeTextFile } from "../native/fs";

const META_FILE = "backup.encryption.json";
const ENC_DIR = ".enc";
const KDF_ITERATIONS = 210_000;

type EncryptionMeta = {
  version: 1;
  algorithm: "AES-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  saltB64: string;
  files: Array<{
    path: string;
    encPath: string;
    nonceB64: string;
  }>;
};

function b64FromBytes(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin);
}

function bytesFromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function relPath(root: string, full: string): string {
  const pfx = root.endsWith("/") ? root : `${root}/`;
  return full.startsWith(pfx) ? full.slice(pfx.length) : full;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: toArrayBuffer(salt), iterations },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function backupEncryptionMetaPath(dir: string): Promise<string> {
  return joinPath(dir, META_FILE);
}

export async function readBackupEncryptionMeta(dir: string): Promise<EncryptionMeta | null> {
  const p = await backupEncryptionMetaPath(dir);
  if (!(await pathExists(p))) return null;
  const t = await readTextFile(p);
  const json = JSON.parse(t) as EncryptionMeta;
  if (!json || json.version !== 1 || !Array.isArray(json.files)) return null;
  return json;
}

export async function encryptBackupFolder(dir: string, passphrase: string): Promise<void> {
  const all = await listFilesRecursive(dir);
  const files = all.filter((p) => {
    const r = relPath(dir, p);
    return r !== META_FILE && !r.startsWith(`${ENC_DIR}/`);
  });
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(passphrase, salt, KDF_ITERATIONS);
  const outDir = joinPath(dir, ENC_DIR);
  await mkdirAll(outDir);
  const meta: EncryptionMeta = {
    version: 1,
    algorithm: "AES-GCM",
    kdf: "PBKDF2-SHA256",
    iterations: KDF_ITERATIONS,
    saltB64: b64FromBytes(salt),
    files: []
  };

  for (const file of files) {
    const r = relPath(dir, file);
    const encPath = `${ENC_DIR}/${r}.enc`;
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const plain = await readBytes(file);
    const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: toArrayBuffer(nonce) }, key, toArrayBuffer(plain)));
    await writeBytes(joinPath(dir, encPath), cipher);
    await removeFile(file);
    meta.files.push({ path: r, encPath, nonceB64: b64FromBytes(nonce) });
  }

  await writeTextFile(joinPath(dir, META_FILE), JSON.stringify(meta, null, 2));
}

export async function decryptBackupToDir(encryptedDir: string, outDir: string, passphrase: string): Promise<void> {
  const meta = await readBackupEncryptionMeta(encryptedDir);
  if (!meta) throw new Error("Selected backup folder is not encrypted.");
  const key = await deriveKey(passphrase, bytesFromB64(meta.saltB64), meta.iterations);
  for (const f of meta.files) {
    const encAbs = joinPath(encryptedDir, f.encPath);
    const plainAbs = joinPath(outDir, f.path);
    const cipher = await readBytes(encAbs);
    const nonce = bytesFromB64(f.nonceB64);
    let plain: ArrayBuffer;
    try {
      plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: toArrayBuffer(nonce) }, key, toArrayBuffer(cipher));
    } catch {
      throw new Error("Wrong passphrase or corrupted encrypted backup.");
    }
    await writeBytes(plainAbs, new Uint8Array(plain));
  }
}
