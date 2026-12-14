import { createInitialWorkspace, FULL_ADDER_IC, HALF_ADDER_IC } from '../presets/demoCircuits';
import { CircuitGraph, CircuitNode, ICDefinition, SavedProject, Wire } from '../types/circuit';
import { downloadBlob } from '../export/download';

const WORKSPACE_KEY = 'logicflow_active_workspace_v1';
const PROJECTS_KEY = 'logicflow_saved_projects_v1';
const CUSTOM_ICS_KEY = 'logicflow_custom_ics_v1';

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function sanitizeNode(raw: unknown): CircuitNode | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.type !== 'string' || !raw.type) return null;
  const x = typeof raw.x === 'number' && Number.isFinite(raw.x) ? raw.x : 0;
  const y = typeof raw.y === 'number' && Number.isFinite(raw.y) ? raw.y : 0;
  const properties = isRecord(raw.properties) ? raw.properties : {};
  const state = isRecord(raw.state) ? raw.state : {};
  return {
    ...(raw as unknown as CircuitNode),
    id: raw.id,
    x,
    y,
    properties: { ...properties } as CircuitNode['properties'],
    state: { ...state } as CircuitNode['state'],
  };
}

function sanitizeWire(raw: unknown): Wire | null {
  if (!isRecord(raw)) return null;
  if (
    typeof raw.id !== 'string' || !raw.id ||
    typeof raw.fromNodeId !== 'string' || !raw.fromNodeId ||
    typeof raw.fromPinId !== 'string' || !raw.fromPinId ||
    typeof raw.toNodeId !== 'string' || !raw.toNodeId ||
    typeof raw.toPinId !== 'string' || !raw.toPinId
  ) {
    return null;
  }
  return raw as unknown as Wire;
}

function sanitizeGraph(raw: unknown): CircuitGraph | null {
  if (!isRecord(raw) || !Array.isArray(raw.nodes) || !Array.isArray(raw.wires)) {
    return null;
  }
  const nodes = raw.nodes
    .map(sanitizeNode)
    .filter((n): n is CircuitNode => n !== null);
  const wires = raw.wires
    .map(sanitizeWire)
    .filter((w): w is Wire => w !== null);
  return { nodes, wires };
}

function sanitizeICDefinition(raw: unknown): ICDefinition | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.name !== 'string' || !raw.name) return null;
  if (!Array.isArray(raw.inputs) || !Array.isArray(raw.outputs)) return null;
  const graph = sanitizeGraph(raw.graph);
  if (!graph) return null;
  return {
    ...(raw as unknown as ICDefinition),
    id: raw.id,
    name: raw.name,
    shortName: typeof raw.shortName === 'string' && raw.shortName ? raw.shortName : raw.name.slice(0, 8),
    graph,
  };
}

function sanitizeSavedProject(raw: unknown): SavedProject | null {
  if (!isRecord(raw)) return null;
  const graph = sanitizeGraph(raw.graph);
  if (!graph) return null;
  const customICs = Array.isArray(raw.customICs)
    ? raw.customICs
        .map(sanitizeICDefinition)
        .filter((ic): ic is ICDefinition => ic !== null)
    : [];
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `proj_${Date.now().toString(36)}`,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Схема без названия',
    description: typeof raw.description === 'string' ? raw.description : undefined,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    graph,
    customICs,
  };
}

export function loadActiveWorkspace(): SavedProject {
  try {
    const raw = localStorage.getItem(WORKSPACE_KEY);
    if (!raw) return createInitialWorkspace();
    const parsed = sanitizeSavedProject(JSON.parse(raw));
    return parsed ?? createInitialWorkspace();
  } catch {
    return createInitialWorkspace();
  }
}

export function saveActiveWorkspace(project: SavedProject): void {
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify(project));
}

export function loadCustomICLibrary(): ICDefinition[] {
  try {
    const raw = localStorage.getItem(CUSTOM_ICS_KEY);
    if (!raw) return [HALF_ADDER_IC, FULL_ADDER_IC];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [HALF_ADDER_IC, FULL_ADDER_IC];
    const clean = parsed
      .map(sanitizeICDefinition)
      .filter((ic): ic is ICDefinition => ic !== null);
    const ids = new Set(clean.map((i) => i.id));
    const merged = [...clean];
    if (!ids.has(HALF_ADDER_IC.id)) merged.unshift(HALF_ADDER_IC);
    if (!ids.has(FULL_ADDER_IC.id)) merged.splice(1, 0, FULL_ADDER_IC);
    return merged;
  } catch {
    return [HALF_ADDER_IC, FULL_ADDER_IC];
  }
}

export function saveCustomICLibrary(ics: ICDefinition[]): void {
  localStorage.setItem(CUSTOM_ICS_KEY, JSON.stringify(ics));
}

export function loadSavedProjects(): SavedProject[] {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeSavedProject)
      .filter((p): p is SavedProject => p !== null);
  } catch {
    return [];
  }
}

export function saveProjectToList(project: SavedProject): SavedProject[] {
  const existing = loadSavedProjects();
  const idx = existing.findIndex((p) => p.id === project.id);
  const updatedRecord: SavedProject = {
    ...project,
    updatedAt: new Date().toISOString(),
  };
  let next: SavedProject[];
  if (idx >= 0) {
    next = [...existing];
    next[idx] = updatedRecord;
  } else {
    next = [updatedRecord, ...existing];
  }
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(next));
  return next;
}

export function deleteProjectFromList(projectId: string): SavedProject[] {
  const next = loadSavedProjects().filter((p) => p.id !== projectId);
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(next));
  return next;
}

export interface ExportBundle {
  format: 'logicflow-studio-v1';
  exportedAt: string;
  project: SavedProject;
}

export function exportProjectJson(project: SavedProject): void {
  const bundle: ExportBundle = {
    format: 'logicflow-studio-v1',
    exportedAt: new Date().toISOString(),
    project,
  };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], {
    type: 'application/json',
  });
  const rawName = typeof project.name === 'string' ? project.name : '';
  const safeName =
    rawName
      .trim()
      .replace(/[^a-zA-Zа-яА-ЯёЁ0-9_-]+/g, '_')
      .slice(0, 48) || 'circuit';
  downloadBlob(blob, `${safeName}.logic.json`);
}

export function parseImportedProjectJson(rawText: string): SavedProject {
  const parsed: unknown = JSON.parse(rawText);
  const candidate =
    isRecord(parsed) && parsed.format === 'logicflow-studio-v1' && parsed.project
      ? parsed.project
      : parsed;

  const clean = sanitizeSavedProject(candidate);
  if (!clean) {
    throw new Error('Некорректный формат JSON-файла схемы');
  }

  return {
    ...clean,
    name:
      isRecord(candidate) && typeof candidate.name === 'string' && candidate.name.trim()
        ? candidate.name
        : 'Импортированная схема',
    updatedAt: new Date().toISOString(),
  };
}
