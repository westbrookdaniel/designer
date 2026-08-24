// Persistence layer: the ONLY module that touches project files.
//
// - all mutations run through a serialized queue (no interleaved read-modify-write)
// - writes are atomic (tmp + rename) so a crash can't corrupt JSON
// - every write records the content hash so the watcher can tell
//   self-writes from external edits without timing hacks

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, rmSync, lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  normalizeLayout,
  normalizeRegistry,
  isValidLayoutBody,
  type LayoutDoc,
  type Registry,
} from "./schema";

let root = process.cwd();

export function setProjectRoot(dir: string): void {
  root = dir;
}
export function projectRoot(): string {
  return root;
}
export function designsDir(): string {
  return join(root, "designs");
}
export function registryFile(): string {
  return join(root, "registry.json");
}
export function designDir(id: string): string {
  return join(designsDir(), id);
}
export function layoutFile(id: string): string {
  return join(designDir(id), "layout.json");
}

// ---- serialized mutation queue ----
let queue: Promise<unknown> = Promise.resolve();

export function enqueue<T>(fn: () => T | Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

/** Alias with intent: wrap a whole multi-step mutation so no other writer
 *  interleaves. Domain ops must use ONE runExclusive at their top level —
 *  never enqueue inside enqueue (deadlock). */
export const runExclusive = enqueue;

// ---- atomic io + hash bookkeeping ----
const writtenHashes = new Map<string, string>();

function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT")) return null;
    throw error;
  }
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

/** True when the file on disk differs from what we last wrote. */
export function changedExternally(path: string): boolean {
  const disk = readText(path);
  const known = writtenHashes.get(path);
  if (disk === null) return true; // a missing watched file is an external deletion
  return known !== sha256(disk);
}

export function atomicWrite(path: string, body: string): string {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, body);
  try {
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
  const revision = sha256(body);
  writtenHashes.set(path, revision);
  return revision;
}

export class CorruptJsonError extends Error {
  constructor(public readonly path: string, cause?: unknown) {
    super(`corrupt JSON at ${path}`, { cause });
    this.name = "CorruptJsonError";
  }
}

export class StaleLayoutError extends Error {
  constructor(
    public readonly currentRevision: string,
    public readonly currentDesign: LayoutDoc,
  ) {
    super("design replacement is based on a stale revision");
    this.name = "StaleLayoutError";
  }
}

function parseJson(path: string): unknown | undefined {
  const text = readText(path);
  if (text === null) return undefined;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new CorruptJsonError(path, error);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStoredDesign(value: unknown): boolean {
  return isValidLayoutBody(value);
}

function isStoredRegistry(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.designs);
}

function serializeLayout(doc: LayoutDoc): string {
  return JSON.stringify(doc, null, 2) + "\n";
}

function emptyLayout(): LayoutDoc {
  return { version: 1, boards: [], notes: [] };
}

// ---- registry ----
export function loadRegistry(): Registry {
  const raw = parseJson(registryFile());
  if (raw !== undefined && !isStoredRegistry(raw)) throw new CorruptJsonError(registryFile());
  return normalizeRegistry(raw);
}

export function saveRegistryRaw(reg: Registry): void {
  atomicWrite(registryFile(), JSON.stringify(reg, null, 2) + "\n");
}

/** Serialized registry mutation. fn receives a fresh copy; its return is saved. */
export async function mutateRegistry<T>(
  fn: (reg: Registry) => T | Promise<T>
): Promise<T> {
  return enqueue(async () => {
    const reg = loadRegistry();
    const result = await fn(reg);
    saveRegistryRaw(reg);
    return result;
  });
}

// ---- design docs ----
export function loadLayout(designId: string): LayoutDoc {
  return loadLayoutSnapshot(designId).design;
}

export async function saveLayout(designId: string, doc: LayoutDoc): Promise<void> {
  return enqueue(() => {
    saveLayoutRaw(designId, doc);
  });
}

/** Write a design while already holding the store queue. */
export function saveLayoutRaw(designId: string, doc: LayoutDoc): string {
  return atomicWrite(layoutFile(designId), serializeLayout(doc));
}

export interface LayoutSnapshot {
  design: LayoutDoc;
  revision: string;
}

/** Read and hash one exact on-disk version. Missing design files are empty. */
export function loadLayoutSnapshot(designId: string): LayoutSnapshot {
  const path = layoutFile(designId);
  const rawText = readText(path);
  if (rawText === null) {
    const design = emptyLayout();
    return { design, revision: revisionForLayout(design) };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch (error) {
    throw new CorruptJsonError(path, error);
  }
  if (!isStoredDesign(raw)) throw new CorruptJsonError(path);
  return { design: normalizeLayout(raw), revision: sha256(rawText) };
}

export function revisionForLayout(doc: LayoutDoc): string {
  return sha256(serializeLayout(doc));
}

/** Serialized design mutation. fn mutates the fresh doc IN PLACE — return
 *  values are ignored for persistence (use replaceLayout for wholesale
 *  swaps). Also bumps the design updatedAt in the registry within the same
 *  lock. */
export async function mutateLayout<T>(
  designId: string,
  fn: (doc: LayoutDoc) => T | Promise<T>
): Promise<T> {
  const outcome = await mutateLayoutWithRevision(designId, fn);
  return outcome.result;
}

export async function mutateLayoutWithRevision<T>(
  designId: string,
  fn: (doc: LayoutDoc) => T | Promise<T>
): Promise<{ result: T; revision: string }> {
  return enqueue(async () => {
    const doc = loadLayout(designId);
    const result = await fn(doc);
    const revision = saveLayoutRaw(designId, doc);
    bumpUpdatedAt(designId);
    return { result, revision };
  });
}

/** Wholesale-replace a design's design doc (serialized + bumps updatedAt). */
export async function replaceLayout(
  designId: string,
  doc: LayoutDoc,
  expectedRevision?: string,
): Promise<string> {
  return enqueue(() => {
    const current = loadLayoutSnapshot(designId);
    if (expectedRevision !== undefined && expectedRevision !== current.revision) {
      throw new StaleLayoutError(current.revision, current.design);
    }
    const revision = saveLayoutRaw(designId, doc);
    bumpUpdatedAt(designId);
    return revision;
  });
}

function bumpUpdatedAt(designId: string): void {
  const reg = loadRegistry();
  const meta = reg.designs.find((c) => c.id === designId);
  if (meta) {
    meta.updatedAt = Date.now();
    saveRegistryRaw(reg);
  }
}

// ---- board files ----
export function boardPath(designId: string, file: string): string {
  const safe = file.replace(/[\/\\]/g, "");
  return join(designDir(designId), "boards", safe);
}

function isRegularBoardFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch (error) {
    if (isErrno(error, "ENOENT")) return false;
    throw error;
  }
}

export function boardExists(designId: string, file: string): boolean {
  return isRegularBoardFile(boardPath(designId, file));
}

export function readBoard(designId: string, file: string): string | null {
  if (!isRegularBoardFile(boardPath(designId, file))) return null;
  return readText(boardPath(designId, file));
}

export function writeBoardFile(designId: string, file: string, body: string): void {
  const safe = file.replace(/[\/\\]/g, "");
  if (!safe || safe === "." || safe === ".." || safe.includes("\0")) {
    throw new Error("invalid board file name");
  }
  atomicWrite(boardPath(designId, safe), body);
}

export function deleteDesignDir(id: string): Promise<void> {
  return enqueue(() => {
    const dir = designDir(id);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  });
}
