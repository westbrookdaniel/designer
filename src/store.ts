// Persistence layer: the ONLY module that touches project files.
//
// - all mutations run through a serialized queue (no interleaved read-modify-write)
// - writes are atomic (tmp + rename) so a crash can't corrupt JSON
// - every write records the content hash so the watcher can tell
//   self-writes from external edits without timing hacks

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  normalizeDesign,
  normalizeRegistry,
  type DesignDoc,
  type Registry,
} from "./schema";

let root = process.cwd();

export function setProjectRoot(dir: string): void {
  root = dir;
}
export function projectRoot(): string {
  return root;
}
export function canvasesDir(): string {
  return join(root, "canvases");
}
export function registryFile(): string {
  return join(root, "registry.json");
}
export function canvasDir(id: string): string {
  return join(canvasesDir(), id);
}
export function designFile(id: string): string {
  return join(canvasDir(id), "design.json");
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
  } catch {
    return null;
  }
}

/** True when the file on disk differs from what we last wrote. */
export function changedExternally(path: string): boolean {
  const disk = readText(path);
  const known = writtenHashes.get(path);
  if (disk === null) return known !== null; // deleted externally
  return known !== sha256(disk);
}

function atomicWrite(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, body);
  renameSync(tmp, path);
  writtenHashes.set(path, sha256(body));
}

function parseJson(path: string): any | null {
  const text = readText(path);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    console.error(`[designer] corrupt json at ${path} — ignoring until fixed`);
    return null;
  }
}

// ---- registry ----
export function loadRegistry(): Registry {
  return normalizeRegistry(parseJson(registryFile()));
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
export function loadDesign(canvasId: string): DesignDoc {
  return normalizeDesign(parseJson(designFile(canvasId)));
}

export async function saveDesign(canvasId: string, doc: DesignDoc): Promise<void> {
  return enqueue(() => {
    atomicWrite(designFile(canvasId), JSON.stringify(doc, null, 2) + "\n");
  });
}

/** Serialized design mutation. fn mutates the fresh doc IN PLACE — return
 *  values are ignored for persistence (use replaceDesign for wholesale
 *  swaps). Also bumps the canvas updatedAt in the registry within the same
 *  lock. */
export async function mutateDesign<T>(
  canvasId: string,
  fn: (doc: DesignDoc) => T | Promise<T>
): Promise<T> {
  return enqueue(async () => {
    const doc = loadDesign(canvasId);
    const result = await fn(doc);
    atomicWrite(designFile(canvasId), JSON.stringify(doc, null, 2) + "\n");
    bumpUpdatedAt(canvasId);
    return result;
  });
}

/** Wholesale-replace a canvas's design doc (serialized + bumps updatedAt). */
export async function replaceDesign(canvasId: string, doc: DesignDoc): Promise<void> {
  return enqueue(() => {
    atomicWrite(designFile(canvasId), JSON.stringify(doc, null, 2) + "\n");
    bumpUpdatedAt(canvasId);
  });
}

function bumpUpdatedAt(canvasId: string): void {
  const reg = loadRegistry();
  const meta = reg.canvases.find((c) => c.id === canvasId);
  if (meta) {
    meta.updatedAt = Date.now();
    saveRegistryRaw(reg);
  }
}

// ---- board files ----
export function boardPath(canvasId: string, file: string): string {
  const safe = file.replace(/[\/\\]/g, "");
  return join(canvasDir(canvasId), "boards", safe);
}

export function boardExists(canvasId: string, file: string): boolean {
  return existsSync(boardPath(canvasId, file));
}

export function readBoard(canvasId: string, file: string): string | null {
  return readText(boardPath(canvasId, file));
}

export function writeBoardFile(canvasId: string, file: string, body: string): void {
  atomicWrite(boardPath(canvasId, file), body);
}

export function deleteCanvasDir(id: string): Promise<void> {
  return enqueue(() => {
    const dir = canvasDir(id);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  });
}
