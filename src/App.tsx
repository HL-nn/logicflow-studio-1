import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen } from 'lucide-react';
import { CanvasWorkspace } from './components/CanvasWorkspace';
import { CreateICModal } from './components/CreateICModal';
import { InspectorPanel } from './components/InspectorPanel';
import { PaletteSidebar } from './components/PaletteSidebar';
import { ProjectsModal } from './components/ProjectsModal';
import { TopToolbar } from './components/TopToolbar';
import { TruthTableModal } from './components/TruthTableModal';
import { HelpModal } from './components/HelpModal';
import { ExportSheetModal } from './components/print/ExportSheetModal';
import { COMPONENT_CATALOG, getNodeGeometry } from './engine/catalog';
import {
  getAutoLabelKind,
  getDefinition,
  getInternalScheme,
  isTickableType,
} from './library';
import {
  collapseExpandedGroup,
  replaceNodeWithExpandedGroup,
  seedPinsForExpandedGroup,
} from './engine/expand';
import { InternalSchemeModal } from './components/InternalSchemeModal';
import {
  exportSchemePng,
  exportSchemeSvg,
  exportWordReport,
} from './export/exportReport';
import { applySimulationStates, simulateCircuit } from './engine/simulator';
import { DemoPreset } from './presets/demoCircuits';
import {
  deleteProjectFromList,
  exportProjectJson,
  loadActiveWorkspace,
  loadCustomICLibrary,
  loadSavedProjects,
  parseImportedProjectJson,
  saveActiveWorkspace,
  saveCustomICLibrary,
  saveProjectToList,
} from './services/storage';
import {
  CircuitGraph,
  CircuitNode,
  ComponentType,
  ICDefinition,
  NodeProperties,
  SavedProject,
  SimulationResult,
  Wire,
  WireTap,
} from './types/circuit';
import { remapWires } from './engine/wireGeometry';

const MAX_HISTORY = 50;

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

function buildIcMap(ics: ICDefinition[]): Record<string, ICDefinition> {
  const map: Record<string, ICDefinition> = Object.create(null);
  for (const ic of ics) {
    map[ic.id] = ic;
  }
  return map;
}

/* Автоподписи: какие элементы считать «входами» (буквы A, B, C...)
 * и «выходами» (Y, Y1...) — спрашиваем у библиотеки (флаг autoLabel),
 * а не зашиваем список типов здесь. */
function nextInputLabel(nodes: CircuitNode[]): string {
  const used = new Set(
    nodes
      .filter((n) => getAutoLabelKind(n.type) === 'input')
      .map((n) => n.properties.label?.trim().toUpperCase())
      .filter(Boolean)
  );
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (const ch of alphabet) {
    if (!used.has(ch)) return ch;
  }
  return `X${nodes.length + 1}`;
}

function nextOutputLabel(nodes: CircuitNode[]): string {
  const outs = nodes.filter((n) => getAutoLabelKind(n.type) === 'output');
  if (outs.length === 0) return 'Y';
  const used = new Set(
    outs.map((n) => n.properties.label?.trim().toUpperCase()).filter(Boolean)
  );
  for (let i = 1; i <= 32; i++) {
    const candidate = i === 1 && !used.has('Y') ? 'Y' : `Y${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `OUT${outs.length + 1}`;
}

export const App: React.FC = () => {
  const initialProject = useMemo(() => loadActiveWorkspace(), []);
  const [projectId, setProjectId] = useState<string>(initialProject.id);
  const [projectName, setProjectName] = useState<string>(initialProject.name);
  const [customICs, setCustomICs] = useState<ICDefinition[]>(() => {
    const lib = loadCustomICLibrary();
    const map = new Map(lib.map((ic) => [ic.id, ic]));
    for (const ic of initialProject.customICs ?? []) {
      map.set(ic.id, ic);
    }
    return Array.from(map.values());
  });

  const icMap = useMemo(() => buildIcMap(customICs), [customICs]);

  // Initial simulation settle
  const initialSettled = useMemo(() => {
    const sim = simulateCircuit(initialProject.graph, icMap);
    return {
      graph: {
        nodes: applySimulationStates(initialProject.graph.nodes, sim.nodeStates),
        wires: initialProject.graph.wires,
      },
      sim,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [graph, setGraph] = useState<CircuitGraph>(initialSettled.graph);
  const [simulation, setSimulation] = useState<SimulationResult>(
    initialSettled.sim
  );

  const [past, setPast] = useState<CircuitGraph[]>([]);
  const [future, setFuture] = useState<CircuitGraph[]>([]);

  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
  const [selectedWireId, setSelectedWireId] = useState<string | null>(null);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [clockRunning, setClockRunning] = useState<boolean>(true);

  const [showTruthModal, setShowTruthModal] = useState<boolean>(false);
  // Справочник: открыт + с какого элемента (если открыли из инспектора)
  const [showHelpModal, setShowHelpModal] = useState<boolean>(false);
  const [showExportSheet, setShowExportSheet] = useState<boolean>(false);
  const [helpFocusType, setHelpFocusType] = useState<string | undefined>(
    undefined
  );
  const [showCreateICModal, setShowCreateICModal] = useState<boolean>(false);
  // Какой элемент сейчас раскрыт в окне «Внутренняя схема» (id узла на холсте)
  const [internalViewNodeId, setInternalViewNodeId] = useState<string | null>(null);
  const [showProjectsModal, setShowProjectsModal] = useState<boolean>(false);
  // Боковые панели сворачиваются, чтобы освободить место под холст.
  // На узком экране (≤ 1100 пк) стартуют свёрнутыми и, когда открыты,
  // лежат поверх холста, а не сжимают его.
  const isNarrowScreen = () => window.innerWidth <= 1100;
  const [paletteOpen, setPaletteOpen] = useState<boolean>(() => !isNarrowScreen());
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => !isNarrowScreen());
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() =>
    loadSavedProjects()
  );
  const [toast, setToast] = useState<string | null>(null);

  // Тема оформления: 'dark' | 'light', выбор сохраняется в localStorage.
  // Класс на <body> переключает CSS-переменные (см. body.light в styles.css).
  const THEME_KEY = 'logicflow_theme';
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  useEffect(() => {
    document.body.classList.toggle('light', theme === 'light');
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      /* localStorage недоступен — тема просто не сохранится */
    }
  }, [theme]);

  const clipboardRef = useRef<{ nodes: CircuitNode[]; wires: Wire[] } | null>(
    null
  );
  const pasteCountRef = useRef(0);
  const prevPinsRef = useRef<Record<string, Record<string, boolean>> | undefined>(
    initialSettled.sim.pinValues
  );
  const graphRef = useRef(graph);
  graphRef.current = graph;
  const customICsRef = useRef(customICs);
  customICsRef.current = customICs;
  const icMapRef = useRef(icMap);
  icMapRef.current = icMap;
  const lastClockFlipRef = useRef<Record<string, number>>({});
  const stepClockTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workspaceSaveErrorRef = useRef(false);
  const lastTextHistoryRef = useRef<{ nodeId: string; ts: number } | null>(null);

  const clearStepClockTimer = useCallback(() => {
    if (stepClockTimerRef.current !== null) {
      clearTimeout(stepClockTimerRef.current);
      stepClockTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearStepClockTimer, [clearStepClockTimer]);

  const showToastMessage = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const evaluateAndCommit = useCallback(
    (
      nextGraph: CircuitGraph,
      options?: {
        recordHistory?: boolean;
        beforeGraph?: CircuitGraph;
        coldStart?: boolean;
        /** Стартовые значения пинов для новых узлов (перенос состояния при развёртке). */
        seedPins?: Record<string, Record<string, boolean>>;
      }
    ) => {
      if (options?.recordHistory) {
        const snapshot = options.beforeGraph ?? graphRef.current;
        setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), snapshot]);
        setFuture([]);
      }

      const sim = simulateCircuit(
        nextGraph,
        icMapRef.current,
        options?.coldStart
          ? undefined
          : { ...prevPinsRef.current, ...options?.seedPins }
      );
      prevPinsRef.current = sim.pinValues;

      const settledGraph: CircuitGraph = {
        nodes: applySimulationStates(nextGraph.nodes, sim.nodeStates),
        wires: nextGraph.wires,
      };
      setGraph(settledGraph);
      setSimulation(sim);
    },
    []
  );

  // Persist active workspace & IC library to localStorage (debounced to avoid jank on clock ticks & drags)
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        saveActiveWorkspace({
          id: projectId,
          name: projectName,
          updatedAt: new Date().toISOString(),
          graph,
          customICs,
        });
        workspaceSaveErrorRef.current = false;
      } catch {
        if (!workspaceSaveErrorRef.current) {
          workspaceSaveErrorRef.current = true;
          showToastMessage('Не удалось сохранить рабочую область в браузере');
        }
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [customICs, graph, projectId, projectName, showToastMessage]);

  useEffect(() => {
    try {
      saveCustomICLibrary(customICs);
    } catch {
      showToastMessage('Не удалось сохранить библиотеку микросхем в браузере');
    }
  }, [customICs, showToastMessage]);

  // Real-time Clock Pulse Scheduler
  // Какие элементы «тикают» — решает библиотека (флаг tickable):
  // сейчас это Clock, но новый автотактируемый элемент заработает сам.
  useEffect(() => {
    if (!clockRunning) return;
    clearStepClockTimer();
    const timer = setInterval(() => {
      const current = graphRef.current;
      const clocks = current.nodes.filter((n) => isTickableType(n.type));
      if (clocks.length === 0) return;

      const now = performance.now();
      let anyFlipped = false;
      const updatedNodes = current.nodes.map((node) => {
        if (!isTickableType(node.type)) return node;
        const hz = Math.max(0.25, node.properties.frequencyHz ?? 1);
        const halfPeriodMs = 1000 / (2 * hz);
        const last = lastClockFlipRef.current[node.id] ?? 0;
        if (now - last >= halfPeriodMs) {
          lastClockFlipRef.current[node.id] = now;
          anyFlipped = true;
          return {
            ...node,
            state: {
              ...node.state,
              value: !node.state?.value,
            },
          };
        }
        return node;
      });

      if (anyFlipped) {
        evaluateAndCommit({ nodes: updatedNodes, wires: current.wires });
      }
    }, 40);

    return () => clearInterval(timer);
  }, [clearStepClockTimer, clockRunning, evaluateAndCommit]);

  const handleStepClock = useCallback(() => {
    clearStepClockTimer();
    setClockRunning(false);
    const current = graphRef.current;
    const hasClocks = current.nodes.some((n) => isTickableType(n.type));
    if (!hasClocks) {
      showToastMessage('Добавьте элемент «Генератор тактов (Clock)» для пошагового тактирования');
      return;
    }

    // Rising edge (0 -> 1)
    const highNodes = current.nodes.map((n) =>
      isTickableType(n.type) ? { ...n, state: { ...n.state, value: true } } : n
    );
    evaluateAndCommit({ nodes: highNodes, wires: current.wires });

    // Falling edge after 150ms visual flash
    stepClockTimerRef.current = setTimeout(() => {
      stepClockTimerRef.current = null;
      const latest = graphRef.current;
      const lowNodes = latest.nodes.map((n) =>
        isTickableType(n.type) ? { ...n, state: { ...n.state, value: false } } : n
      );
      evaluateAndCommit({ nodes: lowNodes, wires: latest.wires });
    }, 150);
  }, [clearStepClockTimer, evaluateAndCommit, showToastMessage]);

  const handleResetState = useCallback(() => {
    clearStepClockTimer();
    const resetNodes = graphRef.current.nodes.map((n) => ({
      ...n,
      state: { value: false, prevClk: false, invalid: false },
    }));
    prevPinsRef.current = undefined;
    evaluateAndCommit(
      { nodes: resetNodes, wires: graphRef.current.wires },
      { coldStart: true }
    );
    showToastMessage('Состояния триггеров и входов сброшены в 0');
  }, [clearStepClockTimer, evaluateAndCommit, showToastMessage]);

  const handleUndo = useCallback(() => {
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [graphRef.current, ...f.slice(0, MAX_HISTORY - 1)]);
    prevPinsRef.current = undefined;
    const sim = simulateCircuit(previous, icMapRef.current);
    prevPinsRef.current = sim.pinValues;
    setGraph({
      nodes: applySimulationStates(previous.nodes, sim.nodeStates),
      wires: previous.wires,
    });
    setSimulation(sim);
    const validNodeIds = new Set(previous.nodes.map((n) => n.id));
    setSelectedNodeIds((prev) => new Set([...prev].filter((id) => validNodeIds.has(id))));
    setSelectedWireId((prev) =>
      prev && previous.wires.some((w) => w.id === prev) ? prev : null
    );
  }, [past]);

  const handleRedo = useCallback(() => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-(MAX_HISTORY - 1)), graphRef.current]);
    prevPinsRef.current = undefined;
    const sim = simulateCircuit(next, icMapRef.current);
    prevPinsRef.current = sim.pinValues;
    setGraph({
      nodes: applySimulationStates(next.nodes, sim.nodeStates),
      wires: next.wires,
    });
    setSimulation(sim);
    const validNodeIds = new Set(next.nodes.map((n) => n.id));
    setSelectedNodeIds((prev) => new Set([...prev].filter((id) => validNodeIds.has(id))));
    setSelectedWireId((prev) =>
      prev && next.wires.some((w) => w.id === prev) ? prev : null
    );
  }, [future]);

  const createNodeInstance = useCallback(
    (
      type: ComponentType,
      x: number,
      y: number,
      icId?: string
    ): CircuitNode => {
      const meta = COMPONENT_CATALOG.find((c) => c.type === type);
      const props: NodeProperties = { ...(meta?.defaultProps ?? {}) };

      // автоподпись по флагу элемента: входы получают A, B, C...,
      // выходы — Y, Y1, Y2...
      const labelKind = getAutoLabelKind(type);
      if (labelKind === 'input') {
        props.label = nextInputLabel(graphRef.current.nodes);
      } else if (labelKind === 'output') {
        props.label = nextOutputLabel(graphRef.current.nodes);
      }

      return {
        id: makeId('node'),
        type,
        x,
        y,
        icId,
        properties: props,
        state: { value: false, prevClk: false, invalid: false },
      };
    },
    []
  );

  const handleAddComponentFromPalette = useCallback(
    (type: ComponentType, icId?: string) => {
      const count = graphRef.current.nodes.length;
      const x = 180 + ((count * 30) % 360);
      const y = 120 + ((count * 30) % 260);
      const newNode = createNodeInstance(type, x, y, icId);
      evaluateAndCommit(
        {
          nodes: [...graphRef.current.nodes, newNode],
          wires: graphRef.current.wires,
        },
        { recordHistory: true }
      );
      setSelectedNodeIds(new Set([newNode.id]));
      setSelectedWireId(null);
    },
    [createNodeInstance, evaluateAndCommit]
  );

  const handleDropCatalogItem = useCallback(
    (type: ComponentType, worldX: number, worldY: number, icId?: string) => {
      const newNode = createNodeInstance(type, worldX, worldY, icId);
      evaluateAndCommit(
        {
          nodes: [...graphRef.current.nodes, newNode],
          wires: graphRef.current.wires,
        },
        { recordHistory: true }
      );
      setSelectedNodeIds(new Set([newNode.id]));
      setSelectedWireId(null);
    },
    [createNodeInstance, evaluateAndCommit]
  );

  const handleMoveNodesLive = useCallback(
    (positions: Record<string, { x: number; y: number }>) => {
      setGraph((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          positions[n.id] ? { ...n, x: positions[n.id].x, y: positions[n.id].y } : n
        ),
      }));
    },
    []
  );

  const handleMoveNodesCommit = useCallback((beforeGraph: CircuitGraph) => {
    setPast((prev) => [...prev.slice(-(MAX_HISTORY - 1)), beforeGraph]);
    setFuture([]);
  }, []);

  const handleConnectPins = useCallback(
    (
      fromNodeId: string,
      fromPinId: string,
      toNodeId: string,
      toPinId: string,
      tap?: WireTap
    ) => {
      const current = graphRef.current;
      // Each input pin accepts one driving wire (replaces previous wire on same input)
      const filteredWires = current.wires.filter(
        (w) => !(w.toNodeId === toNodeId && w.toPinId === toPinId)
      );
      const newWire: Wire = {
        id: makeId('wire'),
        fromNodeId,
        fromPinId,
        toNodeId,
        toPinId,
      };
      // Отвод от провода: запоминаем, где на родительском проводе стоит узел.
      // Родитель должен существовать и иметь тот же источник сигнала.
      if (tap) {
        const parent = filteredWires.find((w) => w.id === tap.wireId);
        if (
          parent &&
          parent.fromNodeId === fromNodeId &&
          parent.fromPinId === fromPinId
        ) {
          newWire.tapOf = parent.id;
          newWire.tapT = tap.t;
        }
      }
      evaluateAndCommit(
        { nodes: current.nodes, wires: [...filteredWires, newWire] },
        { recordHistory: true }
      );
    },
    [evaluateAndCommit]
  );

  const handleDeleteWire = useCallback(
    (wireId: string) => {
      const current = graphRef.current;
      evaluateAndCommit(
        {
          nodes: current.nodes,
          wires: current.wires.filter((w) => w.id !== wireId),
        },
        { recordHistory: true }
      );
      if (selectedWireId === wireId) setSelectedWireId(null);
    },
    [evaluateAndCommit, selectedWireId]
  );

  const handleDeleteSelection = useCallback(() => {
    const current = graphRef.current;
    if (selectedWireId) {
      handleDeleteWire(selectedWireId);
      return;
    }
    if (selectedNodeIds.size === 0) return;

    const nextNodes = current.nodes.filter((n) => !selectedNodeIds.has(n.id));
    const nextWires = current.wires.filter(
      (w) =>
        !selectedNodeIds.has(w.fromNodeId) && !selectedNodeIds.has(w.toNodeId)
    );
    setSelectedNodeIds(new Set());
    evaluateAndCommit(
      { nodes: nextNodes, wires: nextWires },
      { recordHistory: true }
    );
  }, [evaluateAndCommit, handleDeleteWire, selectedNodeIds, selectedWireId]);

  const handleDuplicateSelection = useCallback(() => {
    const current = graphRef.current;
    if (selectedNodeIds.size === 0) return;

    const idRemap = new Map<string, string>();
    const newNodes: CircuitNode[] = [];

    for (const n of current.nodes) {
      if (!selectedNodeIds.has(n.id)) continue;
      const newId = makeId('node');
      idRemap.set(n.id, newId);
      newNodes.push({
        ...JSON.parse(JSON.stringify(n)),
        id: newId,
        x: n.x + 30,
        y: n.y + 30,
        // копия вентилей развёрнутого элемента — уже отдельная схема, не часть группы
        expandGroup: undefined,
      });
    }

    const newWires: Wire[] = remapWires(current.wires, idRemap, () => makeId('wire'));

    evaluateAndCommit(
      {
        nodes: [...current.nodes, ...newNodes],
        wires: [...current.wires, ...newWires],
      },
      { recordHistory: true }
    );
    setSelectedNodeIds(new Set(newNodes.map((n) => n.id)));
    setSelectedWireId(null);
  }, [evaluateAndCommit, selectedNodeIds]);

  const handleToggleSwitch = useCallback(
    (nodeId: string) => {
      const current = graphRef.current;
      const nextNodes = current.nodes.map((n) =>
        n.id === nodeId
          ? { ...n, state: { ...n.state, value: !n.state?.value } }
          : n
      );
      evaluateAndCommit({ nodes: nextNodes, wires: current.wires });
    },
    [evaluateAndCommit]
  );

  const handleButtonPress = useCallback(
    (nodeId: string, pressed: boolean) => {
      const current = graphRef.current;
      const nextNodes = current.nodes.map((n) =>
        n.id === nodeId ? { ...n, state: { ...n.state, value: pressed } } : n
      );
      evaluateAndCommit({ nodes: nextNodes, wires: current.wires });
    },
    [evaluateAndCommit]
  );

  const handleUpdateNodeProps = useCallback(
    (nodeId: string, patch: Partial<NodeProperties>) => {
      const current = graphRef.current;
      const updatedNodes = current.nodes.map((n) =>
        n.id === nodeId
          ? { ...n, properties: { ...n.properties, ...patch } }
          : n
      );

      // Prune wires connected to removed pins if inputCount shrunk
      const targetNode = updatedNodes.find((n) => n.id === nodeId);
      let updatedWires = current.wires;
      if (targetNode) {
        const validPins = new Set(
          getNodeGeometry(targetNode, icMapRef.current).pins.map((p) => p.id)
        );
        updatedWires = current.wires.filter((w) => {
          if (w.fromNodeId === nodeId && !validPins.has(w.fromPinId)) return false;
          if (w.toNodeId === nodeId && !validPins.has(w.toPinId)) return false;
          return true;
        });
      }

      const isTextOnlyPatch =
        Object.keys(patch).length > 0 &&
        Object.keys(patch).every((k) => k === 'label' || k === 'noteText');
      const now = Date.now();
      let recordHistory = true;
      if (isTextOnlyPatch) {
        const last = lastTextHistoryRef.current;
        if (last && last.nodeId === nodeId && now - last.ts < 1500) {
          recordHistory = false;
        }
        lastTextHistoryRef.current = { nodeId, ts: now };
      } else {
        lastTextHistoryRef.current = null;
      }

      evaluateAndCommit(
        { nodes: updatedNodes, wires: updatedWires },
        { recordHistory }
      );
    },
    [evaluateAndCommit]
  );

  const anyModalOpen =
    showTruthModal ||
    showHelpModal ||
    showExportSheet ||
    showCreateICModal ||
    Boolean(internalViewNodeId) ||
    showProjectsModal;

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (anyModalOpen) return;
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || active?.isContentEditable) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelection();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        if (selectedNodeIds.size === 0) return;
        const nodes = graphRef.current.nodes.filter((n) =>
          selectedNodeIds.has(n.id)
        );
        const wires = graphRef.current.wires.filter(
          (w) =>
            selectedNodeIds.has(w.fromNodeId) && selectedNodeIds.has(w.toNodeId)
        );
        clipboardRef.current = JSON.parse(JSON.stringify({ nodes, wires }));
        pasteCountRef.current = 0;
        showToastMessage(`Скопировано элементов: ${nodes.length}`);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        const clip = clipboardRef.current;
        if (!clip || clip.nodes.length === 0) return;
        e.preventDefault();
        pasteCountRef.current += 1;
        const offset = 30 * pasteCountRef.current;
        const remap = new Map<string, string>();
        const pastedNodes: CircuitNode[] = clip.nodes.map((n) => {
          const id = makeId('node');
          remap.set(n.id, id);
          // вставленные вентили развёрнутого элемента — отдельная схема, не часть группы
          return {
            ...JSON.parse(JSON.stringify(n)),
            id,
            x: n.x + offset,
            y: n.y + offset,
            expandGroup: undefined,
          };
        });
        const pastedWires: Wire[] = remapWires(clip.wires, remap, () => makeId('wire'));
        evaluateAndCommit(
          {
            nodes: [...graphRef.current.nodes, ...pastedNodes],
            wires: [...graphRef.current.wires, ...pastedWires],
          },
          { recordHistory: true }
        );
        setSelectedNodeIds(new Set(pastedNodes.map((n) => n.id)));
        setSelectedWireId(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelection();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    anyModalOpen,
    evaluateAndCommit,
    handleDeleteSelection,
    handleDuplicateSelection,
    handleRedo,
    handleUndo,
    selectedNodeIds,
    showToastMessage,
  ]);

  const loadFullProjectIntoStudio = useCallback(
    (proj: SavedProject, toastText?: string) => {
      clearStepClockTimer();
      if (proj.customICs?.length) {
        const merged = new Map(customICsRef.current.map((ic) => [ic.id, ic]));
        for (const ic of proj.customICs) merged.set(ic.id, ic);
        const arr = Array.from(merged.values());
        customICsRef.current = arr;
        icMapRef.current = buildIcMap(arr);
        setCustomICs(arr);
      }
      setProjectId(proj.id);
      setProjectName(proj.name);
      setPast([]);
      setFuture([]);
      setSelectedNodeIds(new Set());
      setSelectedWireId(null);
      prevPinsRef.current = undefined;

      const cloneGraph: CircuitGraph = JSON.parse(JSON.stringify(proj.graph));
      evaluateAndCommit(cloneGraph, { coldStart: true });
      if (toastText) showToastMessage(toastText);
    },
    [clearStepClockTimer, evaluateAndCommit, showToastMessage]
  );

  const handleLoadPreset = (preset: DemoPreset) => {
    loadFullProjectIntoStudio(
      {
        id: makeId('proj'),
        name: preset.title,
        description: preset.subtitle,
        updatedAt: new Date().toISOString(),
        graph: preset.graph,
        customICs: preset.customICs ?? [],
      },
      `Загружен пример: «${preset.title}»`
    );
  };

  const handleInspectIC = useCallback(
    (icId: string) => {
      const def = Object.prototype.hasOwnProperty.call(icMapRef.current, icId)
        ? icMapRef.current[icId]
        : undefined;
      if (!def) return;
      loadFullProjectIntoStudio(
        {
          id: makeId('ic_view'),
          name: `Внутренняя схема: ${def.name}`,
          updatedAt: new Date().toISOString(),
          graph: def.graph,
          customICs,
        },
        `Открыта внутренняя схема микросхемы «${def.shortName}»`
      );
    },
    [customICs, loadFullProjectIntoStudio]
  );

  /**
   * Заменить раскрытый элемент на холсте группой базовых вентилей.
   * Внешние провода сохраняются (перекидываются на вентили), действие
   * попадает в историю — его можно отменить.
   */
  const handleExpandInternalView = useCallback(() => {
    const current = graphRef.current;
    const target = current.nodes.find((n) => n.id === internalViewNodeId);
    const scheme = target ? getInternalScheme(target.type) : undefined;
    if (target && scheme) {
      const nextGraph = replaceNodeWithExpandedGroup(current, target, scheme, makeId);
      // Состояние элемента (например, Q триггера) переходит только к его новым вентилям
      const seedPins = seedPinsForExpandedGroup(
        nextGraph,
        scheme,
        prevPinsRef.current?.[target.id] ?? {},
        target.id
      );
      evaluateAndCommit(nextGraph, { recordHistory: true, seedPins });
      // Новые вентили — те, кого не было в старом графе: выделяем их
      const oldIds = new Set(current.nodes.map((n) => n.id));
      setSelectedNodeIds(
        new Set(nextGraph.nodes.filter((n) => !oldIds.has(n.id)).map((n) => n.id))
      );
      setSelectedWireId(null);
      showToastMessage(
        `Элемент заменён вентилями: ${scheme.formula}. Свернуть обратно: выделите любой вентиль → «Свернуть в элемент».`
      );
    }
    setInternalViewNodeId(null);
  }, [evaluateAndCommit, internalViewNodeId, showToastMessage]);

  /** Свернуть группу вентилей (любой её вентиль) обратно в элемент. */
  const handleCollapseExpandedGroup = useCallback(
    (nodeId: string) => {
      const current = graphRef.current;
      // Для триггера: его состояние Q берём с выходного вентиля группы,
      // чтобы после свёртки он не «откатился» к состоянию на момент развёртки
      const groupNode = current.nodes.find((n) => n.id === nodeId);
      const scheme = groupNode ? getInternalScheme(groupNode.expandGroup?.origin.type ?? '') : undefined;
      const qGateId = scheme?.outputs.find((o) => o.pinId === 'q')?.nodeId;
      const qGateNode = current.nodes.find((n) => n.expandGroup?.gateId === qGateId && n.expandGroup?.id === groupNode?.expandGroup?.id);
      const qValue = qGateNode ? prevPinsRef.current?.[qGateNode.id]?.out : undefined;

      let nextGraph = collapseExpandedGroup(current, nodeId);
      if (!nextGraph) return;
      const originId = groupNode!.expandGroup!.origin.id;
      if (qValue !== undefined) {
        // Предыдущий уровень такта — с провода на ножке C, иначе после
        // свёртки элемент «увидит» ложный фронт и переключится
        const clkWire = nextGraph.wires.find((w) => w.toNodeId === originId && w.toPinId === 'clk');
        const clkLevel = clkWire && prevPinsRef.current?.[clkWire.fromNodeId]?.[clkWire.fromPinId];
        nextGraph = {
          ...nextGraph,
          nodes: nextGraph.nodes.map((n) =>
            n.id === originId
              ? { ...n, state: { ...n.state, value: Boolean(qValue), prevClk: Boolean(clkLevel) } }
              : n
          ),
        };
      }
      const restored = nextGraph.nodes.find(
        (n) => !current.nodes.some((old) => old.id === n.id)
      );
      evaluateAndCommit(nextGraph, { recordHistory: true });
      setSelectedNodeIds(restored ? new Set([restored.id]) : new Set());
      setSelectedWireId(null);
      const def = restored ? getDefinition(restored.type) : undefined;
      showToastMessage(`Схема свёрнута в элемент «${def?.shortLabel ?? restored?.type ?? ''}»`);
    },
    [evaluateAndCommit, showToastMessage]
  );

  const handleQuickSave = () => {
    const record: SavedProject = {
      id: projectId === 'active_workspace' ? makeId('proj') : projectId,
      name: projectName.trim() || 'Без названия',
      updatedAt: new Date().toISOString(),
      graph,
      customICs,
    };
    try {
      const projects = saveProjectToList(record);
      setProjectId(record.id);
      setSavedProjects(projects);
    showToastMessage(`Проект «${record.name}» сохранён в библиотеку браузера`);
    } catch {
      showToastMessage('Не удалось сохранить проект в браузере');
    }
  };

  const handleImportJsonFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const imported = parseImportedProjectJson(String(reader.result));
        loadFullProjectIntoStudio(
          imported,
          `Импортирован проект «${imported.name}»`
        );
      } catch (err) {
        showToastMessage(
          err instanceof Error ? err.message : 'Ошибка чтения JSON-файла'
        );
      }
    };
    reader.onerror = () => showToastMessage('Ошибка чтения JSON-файла');
    reader.readAsText(file);
  };

  return (
    <div className="studio-shell">
      <TopToolbar
        projectName={projectName}
        onChangeProjectName={setProjectName}
        clockRunning={clockRunning}
        onToggleClockRunning={() => setClockRunning((v) => !v)}
        onStepClock={handleStepClock}
        onResetState={handleResetState}
        canUndo={past.length > 0}
        canRedo={future.length > 0}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onClearCanvas={() => {
          setSelectedNodeIds(new Set());
          setSelectedWireId(null);
          evaluateAndCommit({ nodes: [], wires: [] }, { recordHistory: true, coldStart: true });
        }}
        onOpenTruthTable={() => setShowTruthModal(true)}
        onOpenCreateIC={() => setShowCreateICModal(true)}
        onOpenProjects={() => setShowProjectsModal(true)}
        onQuickSave={handleQuickSave}
        theme={theme}
        onToggleTheme={() =>
          setTheme((t) => (t === 'dark' ? 'light' : 'dark'))
        }
        onExportJson={() => {
          exportProjectJson({
            id: projectId,
            name: projectName,
            updatedAt: new Date().toISOString(),
            graph,
            customICs,
          });
          showToastMessage('Схема экспортирована в файл .logic.json');
        }}
        onImportJsonFile={handleImportJsonFile}
        onExportPng={async () => {
          try {
            await exportSchemePng(graph, icMap, projectName, {
              wireValues: simulation.wireValues,
              autoLayout: false, // расположение как на холсте
            });
            showToastMessage('Чертёж схемы сохранён в PNG');
          } catch {
            showToastMessage('Не удалось создать PNG');
          }
        }}
        onExportSvg={() => {
          exportSchemeSvg(graph, icMap, projectName, {
            wireValues: simulation.wireValues,
            autoLayout: false,
          });
          showToastMessage('Чертёж схемы сохранён в SVG');
        }}
        onExportWord={async () => {
          try {
            await exportWordReport(graph, icMap, projectName, {
              wireValues: simulation.wireValues,
              autoLayout: false,
            });
            showToastMessage('Word-отчёт собран: схема, таблица, формулы');
          } catch {
            showToastMessage('Не удалось собрать Word-отчёт');
          }
        }}
        onOpenExportSheet={() => setShowExportSheet(true)}
        onOpenHelp={() => {
          setHelpFocusType(undefined);
          setShowHelpModal(true);
        }}
      />

      <main className="studio-main">
        {/* Панель элементов: шапка сворачивает её в узкую полоску слева */}
        <div className={`panel-dock panel-dock-left ${paletteOpen ? '' : 'collapsed'}`}>
          {paletteOpen ? (
            <>
              <button
                type="button"
                className="dock-head"
                onClick={() => setPaletteOpen(false)}
                title="Свернуть панель элементов"
              >
                <span>Элементы</span>
                <PanelLeftClose size={15} />
              </button>
              <PaletteSidebar
                customICs={customICs}
                onAddComponent={handleAddComponentFromPalette}
                onOpenCreateIC={() => setShowCreateICModal(true)}
                onDeleteCustomIC={(icId) => {
                  const nextICs = customICsRef.current.filter((ic) => ic.id !== icId);
                  customICsRef.current = nextICs;
                  icMapRef.current = buildIcMap(nextICs);
                  setCustomICs(nextICs);
                  evaluateAndCommit(graphRef.current, { coldStart: true });
                  showToastMessage('Микросхема удалена из библиотеки');
                }}
                onLoadICIntoEditor={(ic) => handleInspectIC(ic.id)}
              />
            </>
          ) : (
            <button
              type="button"
              className="dock-strip"
              onClick={() => setPaletteOpen(true)}
              title="Раскрыть панель элементов"
            >
              <PanelLeftOpen size={16} />
              <span>Элементы</span>
            </button>
          )}
        </div>

        <CanvasWorkspace
          graph={graph}
          simulation={simulation}
          icMap={icMap}
          selectedNodeIds={selectedNodeIds}
          selectedWireId={selectedWireId}
          snapToGrid={snapToGrid}
          onToggleSnap={() => setSnapToGrid((s) => !s)}
          onSelectNodes={(ids, wireId = null) => {
            setSelectedNodeIds(ids);
            setSelectedWireId(wireId);
            // На узком экране свойства показываются сразу при выделении
            if (ids.size > 0 && isNarrowScreen()) setInspectorOpen(true);
          }}
          onMoveNodesLive={handleMoveNodesLive}
          onMoveNodesCommit={handleMoveNodesCommit}
          onConnectPins={handleConnectPins}
          onDeleteWire={handleDeleteWire}
          onToggleSwitch={handleToggleSwitch}
          onButtonPress={handleButtonPress}
          onDropCatalogItem={handleDropCatalogItem}
          onInspectIC={handleInspectIC}
          onInspectInternal={setInternalViewNodeId}
        />

        {/* Инспектор: сворачивается в полоску справа */}
        <div className={`panel-dock panel-dock-right ${inspectorOpen ? '' : 'collapsed'}`}>
          {inspectorOpen ? (
            <>
              <button
                type="button"
                className="dock-head"
                onClick={() => setInspectorOpen(false)}
                title="Свернуть панель свойств"
              >
                <PanelRightClose size={15} />
                <span>Свойства</span>
              </button>
              <InspectorPanel
                graph={graph}
                simulation={simulation}
                icMap={icMap}
                selectedNodeIds={selectedNodeIds}
                selectedWireId={selectedWireId}
                onUpdateNodeProps={handleUpdateNodeProps}
                onDeleteSelection={handleDeleteSelection}
                onDuplicateSelection={handleDuplicateSelection}
                onOpenCreateICFromSelection={() => setShowCreateICModal(true)}
                onInspectIC={handleInspectIC}
                onInspectInternal={setInternalViewNodeId}
                onCollapseExpandedGroup={handleCollapseExpandedGroup}
                onOpenHelpFor={(type) => {
                  setHelpFocusType(type);
                  setShowHelpModal(true);
                }}
              />
            </>
          ) : (
            <button
              type="button"
              className="dock-strip"
              onClick={() => setInspectorOpen(true)}
              title="Раскрыть панель свойств"
            >
              <PanelRightOpen size={16} />
              <span>Свойства</span>
            </button>
          )}
        </div>
      </main>

      {internalViewNodeId !== null && (
        <InternalSchemeModal
          type={
            // элемент могли удалить, пока окно открыто — тогда окно просто закрывается
            graph.nodes.find((n) => n.id === internalViewNodeId)?.type ?? ''
          }
          pinValues={simulation.pinValues[internalViewNodeId ?? '']}
          onExpand={handleExpandInternalView}
          onClose={() => setInternalViewNodeId(null)}
        />
      )}

      {showHelpModal && (
        <HelpModal
          initialType={helpFocusType}
          onAddComponent={(type) => {
            handleAddComponentFromPalette(type);
            showToastMessage('Элемент добавлен на холст');
          }}
          onClose={() => {
            setShowHelpModal(false);
            setHelpFocusType(undefined);
          }}
        />
      )}

      {showExportSheet && (
        <ExportSheetModal
          graph={graph}
          icMap={icMap}
          projectName={projectName}
          wireValues={simulation.wireValues}
          onClose={() => setShowExportSheet(false)}
          onToast={showToastMessage}
        />
      )}

      {showTruthModal && (
        <TruthTableModal
          graph={graph}
          icMap={icMap}
          onClose={() => setShowTruthModal(false)}
          onApplyInputRow={(valuesByNodeId) => {
            const nextNodes = graph.nodes.map((n) =>
              valuesByNodeId[n.id] !== undefined
                ? { ...n, state: { ...n.state, value: valuesByNodeId[n.id] } }
                : n
            );
            evaluateAndCommit({ nodes: nextNodes, wires: graph.wires });
            showToastMessage('Комбинация входов подана на схему');
          }}
        />
      )}

      {showCreateICModal && (
        <CreateICModal
          graph={graph}
          selectedNodeIds={selectedNodeIds}
          onClose={() => setShowCreateICModal(false)}
          onCreated={(newIc) => {
            setCustomICs((prev) => [...prev, newIc]);
            showToastMessage(
              `Микросхема «${newIc.shortName}» добавлена в левую палитру!`
            );
          }}
        />
      )}

      {showProjectsModal && (
        <ProjectsModal
          savedProjects={savedProjects}
          currentProjectName={projectName}
          onClose={() => setShowProjectsModal(false)}
          onLoadPreset={handleLoadPreset}
          onSaveCurrentAsNew={(title) => {
            const rec: SavedProject = {
              id: makeId('proj'),
              name: title,
              updatedAt: new Date().toISOString(),
              graph,
              customICs,
            };
            try {
              const projects = saveProjectToList(rec);
              setProjectId(rec.id);
              setProjectName(title);
              setSavedProjects(projects);
            showToastMessage(`Схема «${title}» сохранена`);
            } catch {
              showToastMessage('Не удалось сохранить проект в браузере');
            }
          }}
          onLoadSavedProject={(proj) =>
            loadFullProjectIntoStudio(proj, `Открыт проект «${proj.name}»`)
          }
          onDeleteSavedProject={(id) => {
            try {
              setSavedProjects(deleteProjectFromList(id));
            } catch {
              showToastMessage('Не удалось удалить проект из браузера');
            }
          }}
          onNewBlankProject={() => {
            setProjectId(makeId('proj'));
            setProjectName('Новая логическая схема');
            setPast([]);
            setFuture([]);
            setSelectedNodeIds(new Set());
            setSelectedWireId(null);
            prevPinsRef.current = undefined;
            evaluateAndCommit({ nodes: [], wires: [] }, { coldStart: true });
          }}
        />
      )}

      {toast && <div className="studio-toast">{toast}</div>}
    </div>
  );
};

export default App;
