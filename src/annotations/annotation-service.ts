import { invoke } from "@tauri-apps/api/core";
import { isLegacyDocument, normalizeDocument } from "./migration.ts";
import { buildAnchor, resolveTextAnchor } from "./text-anchor.ts";
import type {
  AnnotationDocument,
  AnnotationEntry,
  AnnotationReply,
  AnnotationState,
  CellLocator,
  PageLocator,
  ResolvedAnnotation,
  TextAnchor,
  TextRange,
  TextRangeLocator,
} from "./types";

export interface CreateAnnotationInput {
  scope: AnnotationEntry["scope"];
  locator?: TextRangeLocator | PageLocator | CellLocator | null;
  anchor?: TextAnchor | null;
  text: string;
  tags?: string[];
}

interface AnnotationService {
  document: AnnotationDocument | null;
  path: string;
  stale: boolean;
  damaged: boolean;
  migratedFromV1: boolean;
  resolved: Map<string, ResolvedAnnotation>;
  savedSnapshot: string;
  listeners: Set<() => void>;
}

const service: AnnotationService = {
  document: null,
  path: "",
  stale: false,
  damaged: false,
  migratedFromV1: false,
  resolved: new Map(),
  savedSnapshot: "",
  listeners: new Set(),
};

function newId(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `note-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function onAnnotationsChanged(listener: () => void): void {
  service.listeners.add(listener);
}

function notify(): void {
  for (const listener of service.listeners) listener();
}

let revision = 0;
let original: AnnotationState['original'];
export function resetAnnotations(): void {
  revision++;
  original = undefined;
  service.document = null;
  service.path = "";
  service.stale = false;
  service.damaged = false;
  service.migratedFromV1 = false;
  service.resolved = new Map();
  service.savedSnapshot = "";
  notify();
}

export function annotationDocument(): AnnotationDocument | null {
  return service.document;
}

export function annotationPath(): string {
  return service.path;
}

export function annotationStale(): boolean {
  return service.stale;
}

export function annotationDamaged(): boolean {
  return service.damaged;
}

export function resolvedAnnotations(): ResolvedAnnotation[] {
  return (service.document?.annotations || []).map((entry) => service.resolved.get(entry.id) || { entry, resolution: "resolved" as const });
}

export function resolveEntry(source: string, entry: AnnotationEntry): ResolvedAnnotation {
  if (entry.scope !== "text-range" || !entry.anchor) return { entry, resolution: "resolved" };
  const locator = entry.locator && "start" in entry.locator ? entry.locator : null;
  const outcome = resolveTextAnchor(source, locator, entry.anchor);
  return { entry, resolution: outcome.resolution, range: outcome.resolution === "ambiguous" ? undefined : outcome.range };
}

export function resolveAllAnnotations(source: string): void {
  service.resolved = new Map();
  for (const entry of service.document?.annotations || []) {
    service.resolved.set(entry.id, resolveEntry(source, entry));
  }
}

export function resolutionSummary(): { relocated: number; ambiguous: number; orphaned: number } {
  const summary = { relocated: 0, ambiguous: 0, orphaned: 0 };
  for (const item of service.resolved.values()) {
    if (item.resolution === "resolved") summary.relocated += 1;
    else if (item.resolution === "ambiguous") summary.ambiguous += 1;
    else summary.orphaned += 1;
  }
  return summary;
}

export function commandFailureInfo(error: unknown): { code?: string; message?: string } {
  if (typeof error === "object" && error !== null) {
    const value = error as { code?: string; message?: string };
    return { code: value.code, message: value.message };
  }
  return { message: typeof error === "string" ? error : undefined };
}

export async function loadAnnotations(targetPath: string, source: string): Promise<void> {
  resetAnnotations();
  const ticket = revision;
  try {
    const state = await invoke<AnnotationState>("load_annotations", { targetPath, guarded: true });
    if (ticket !== revision) return;
    original = state.original;
    const raw = state.document;
    service.migratedFromV1 = isLegacyDocument(raw);
    service.document = normalizeDocument(raw, source);
    service.path = state.path;
    service.stale = Boolean(state.stale);
    service.savedSnapshot = JSON.stringify(service.document);
    resolveAllAnnotations(source);
    notify();
  } catch (error) {
    if (ticket !== revision) return;
    const failure = commandFailureInfo(error);
    service.damaged = failure.code === "QNOTE_INVALID";
    notify();
    throw error;
  }
}

export async function recoverAnnotations(targetPath: string): Promise<void> {
  resetAnnotations();
  const ticket = revision;
  const state = await invoke<AnnotationState>("recover_annotations", { targetPath });
  if (ticket !== revision) return;
  original = state.original;
  service.document = normalizeDocument(state.document, "");
  service.path = state.path;
  service.savedSnapshot = JSON.stringify(service.document);
  resolveAllAnnotations("");
  notify();
}

export function restoreAnnotationSnapshot(source: string): void {
  if (!service.savedSnapshot) return;
  service.document = JSON.parse(service.savedSnapshot) as AnnotationDocument;
  resolveAllAnnotations(source);
  notify();
}

export async function persistAnnotations(): Promise<boolean> {
  if (!service.document) return false;
  const ticket = revision;
  try {
    const state = await invoke<AnnotationState>("save_annotations", {
      targetPath: activeSourcePath,
      document: service.document,
      expected: original,
    });
    if (ticket !== revision) return false;
    original = state.original;
    // 保留解析缓存指向的条目对象，保证后续编辑和状态切换立即可见。
    service.document.target = state.document.target;
    service.document.updatedAt = state.document.updatedAt;
    service.path = state.path;
    service.stale = false;
    service.savedSnapshot = JSON.stringify(service.document);
    notify();
    return true;
  } catch (error) {
    notify();
    throw error;
  }
}

// save_annotations needs the target document path; the caller keeps it in sync.
let activeSourcePath = "";

export function setActiveSourcePath(path: string): void {
  activeSourcePath = path;
}

export function updateAnnotationTarget(size: number, modifiedTime: number): void {
  if (!service.document) return;
  const target = { ...service.document.target, size, modifiedTime };
  service.document.target = target;
  const saved = JSON.parse(service.savedSnapshot) as AnnotationDocument;
  service.savedSnapshot = JSON.stringify({ ...saved, target });
}

export async function annotationsChangedOnDisk(): Promise<boolean> {
  if (!original || hasUnsavedSchemaChanges()) return false;
  const before = original;
  const state = await invoke<AnnotationState>('load_annotations', { targetPath: activeSourcePath, guarded: true });
  return original === before && !hasUnsavedSchemaChanges() && before.raw !== state.original?.raw;
}

export async function createAnnotation(input: CreateAnnotationInput): Promise<AnnotationEntry> {
  if (!service.document) throw new Error("批注文件尚未加载。");
  const now = new Date().toISOString();
  const entry: AnnotationEntry = {
    id: newId(),
    scope: input.scope,
    source: "user",
    locator: input.locator ?? null,
    anchor: input.anchor ?? null,
    text: input.text,
    status: "open",
    tags: input.tags || [],
    createdAt: now,
    updatedAt: now,
  };
  service.document.annotations.push(entry);
  service.resolved.set(entry.id, { entry, resolution: "resolved", range: entry.scope === "text-range" && entry.locator ? (entry.locator as TextRange) : undefined });
  notify();
  return entry;
}

export async function updateAnnotationText(id: string, text: string, tags?: string[]): Promise<void> {
  const entry = service.document?.annotations.find((item) => item.id === id);
  if (!entry) return;
  entry.text = text;
  if (tags) entry.tags = tags;
  entry.updatedAt = new Date().toISOString();
  notify();
}

// Scope ownership to this WebView profile without writing a Windows user name to shared notes.
function replyAuthor(create: boolean): string | null {
  const key = 'quickedit.replyAuthor';
  try {
    let id = localStorage.getItem(key);
    if (!id && create) {
      id = newId();
      localStorage.setItem(key, id);
    }
    return id;
  } catch { return null; }
}

export function isOwnReply(reply: AnnotationReply): boolean {
  return reply.source === 'user' && !!reply.authorId && reply.authorId === replyAuthor(false);
}

function replyParent(id: string): AnnotationEntry {
  const matches = service.document?.annotations.filter(item => item.id === id);
  if (matches?.length !== 1) throw new Error('无法确定原批注，请重新打开文件。');
  return matches[0];
}

export function addAnnotationReply(id: string, text: string): void {
  const entry = replyParent(id);
  const body = text.trim();
  if (!body) throw new Error('请填写回复内容。');
  const authorId = replyAuthor(true);
  if (!authorId) throw new Error('无法保存本机回复身份，请检查本地存储。');
  const now = new Date().toISOString();
  (entry.replies ??= []).push({ id: newId(), source: 'user', authorId, text: body, createdAt: now });
  entry.updatedAt = now;
  notify();
}

export function removeAnnotationReply(id: string, replyId: string): void {
  const entry = replyParent(id);
  const replies = entry.replies ?? [];
  const found = replies.filter(reply => reply?.id === replyId);
  if (!replyId || found.length !== 1 || !isOwnReply(found[0])) throw new Error('只能删除自己的回复。');
  replies.splice(replies.indexOf(found[0]), 1);
  if (!replies.length) delete entry.replies;
  entry.updatedAt = new Date().toISOString();
  notify();
}

export async function setAnnotationStatus(id: string, status: "open" | "resolved"): Promise<void> {
  const entry = service.document?.annotations.find((item) => item.id === id);
  if (!entry || entry.status === status) return;
  entry.status = status;
  entry.updatedAt = new Date().toISOString();
  notify();
}

export async function removeAnnotation(id: string): Promise<void> {
  if (!service.document) return;
  service.document.annotations = service.document.annotations.filter((entry) => entry.id !== id);
  service.resolved.delete(id);
  notify();
}

export function hasUnsavedSchemaChanges(): boolean {
  return Boolean(service.document) && JSON.stringify(service.document) !== service.savedSnapshot;
}

// After the source file was saved, refresh text-range locators from the runtime
// positions the editor mapped during editing. Only persist when something moved.
export async function syncAfterSave(source: string, runtimeRanges: Map<string, TextRange>): Promise<boolean> {
  if (!service.document) return false;
  const previous = service.savedSnapshot;
  for (const entry of service.document.annotations) {
    if (entry.scope !== "text-range") continue;
    const range = runtimeRanges.get(entry.id);
    if (!range || range.start === range.end) continue;
    entry.locator = { start: range.start, end: range.end };
    entry.anchor = buildAnchor(source, range);
    entry.updatedAt = entry.updatedAt || entry.createdAt;
    service.resolved.set(entry.id, { entry, resolution: "resolved", range });
  }
  if (JSON.stringify(service.document) === previous) return false;
  return persistAnnotations();
}
