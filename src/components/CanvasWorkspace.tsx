import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Grid, Hand, MousePointer2, ZoomIn, ZoomOut } from 'lucide-react';
import { getNodeGeometry } from '../engine/catalog';
import {
  CircuitGraph,
  ComponentType,
  ICDefinition,
  PinDef,
  SimulationResult,
  Wire,
  WireTap,
} from '../types/circuit';
import {
  bezierPoint,
  buildBezierPath,
  clampTapT,
  nearestT,
  Pt,
  resolveWireEnds,
} from '../engine/wireGeometry';
import { NodeRenderer } from './NodeRenderer';

interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

interface ActiveWireDraft {
  nodeId: string;
  pinId: string;
  direction: 'input' | 'output';
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  /** Задан, если провод тянется как отвод от другого провода. */
  tap?: WireTap;
}

interface SelectionBox {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

export interface CanvasWorkspaceProps {
  graph: CircuitGraph;
  simulation: SimulationResult;
  icMap: Record<string, ICDefinition>;
  selectedNodeIds: Set<string>;
  selectedWireId: string | null;
  snapToGrid: boolean;
  onToggleSnap: () => void;
  onSelectNodes: (ids: Set<string>, wireId?: string | null) => void;
  onMoveNodesLive: (positions: Record<string, { x: number; y: number }>) => void;
  onMoveNodesCommit: (beforeGraph: CircuitGraph) => void;
  onConnectPins: (
    fromNodeId: string,
    fromPinId: string,
    toNodeId: string,
    toPinId: string,
    tap?: WireTap
  ) => void;
  onDeleteWire: (wireId: string) => void;
  onToggleSwitch: (nodeId: string) => void;
  onButtonPress: (nodeId: string, pressed: boolean) => void;
  onDropCatalogItem: (
    type: ComponentType,
    worldX: number,
    worldY: number,
    icId?: string
  ) => void;
  onInspectIC?: (icId: string) => void;
  onInspectInternal?: (nodeId: string) => void;
}

export const CanvasWorkspace: React.FC<CanvasWorkspaceProps> = ({
  graph,
  simulation,
  icMap,
  selectedNodeIds,
  selectedWireId,
  snapToGrid,
  onToggleSnap,
  onSelectNodes,
  onMoveNodesLive,
  onMoveNodesCommit,
  onConnectPins,
  onDeleteWire,
  onToggleSwitch,
  onButtonPress,
  onDropCatalogItem,
  onInspectIC,
  onInspectInternal,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 24, zoom: 1 });
  const [toolMode, setToolMode] = useState<'select' | 'pan'>('select');
  const [spacePressed, setSpacePressed] = useState(false);
  const [hoveredPinKey, setHoveredPinKey] = useState<string | null>(null);
  const [wireDraft, setWireDraft] = useState<ActiveWireDraft | null>(null);
  const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);

  const dragStateRef = useRef<{
    kind: 'pan' | 'nodes' | 'marquee';
    startClientX: number;
    startClientY: number;
    startViewport: Viewport;
    initialNodePositions: Record<string, { x: number; y: number }>;
    beforeGraph: CircuitGraph;
    moved: boolean;
  } | null>(null);

  // Spacebar temporary pan, V select shortcut, Escape cancel, window blur cleanup
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const tag = active?.tagName;
      const isEditing =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(active?.isContentEditable);
      if (e.code === 'Space' && !isEditing) {
        setSpacePressed(true);
      }
      if (!isEditing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'v') {
        setToolMode('select');
      }
      if (e.key === 'Escape') {
        setWireDraft(null);
        setHoveredPinKey(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };
    const onBlur = () => {
      setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - viewport.x) / viewport.zoom,
        y: (clientY - rect.top - viewport.y) / viewport.zoom,
      };
    },
    [viewport]
  );

  // Precompute absolute world pin coordinates for fast wire rendering & magnetic snapping
  const pinWorldMap = useMemo(() => {
    const map = new Map<
      string,
      { nodeId: string; pin: PinDef; worldX: number; worldY: number }
    >();
    for (const node of graph.nodes) {
      const geom = getNodeGeometry(node, icMap);
      for (const pin of geom.pins) {
        map.set(`${node.id}:${pin.id}`, {
          nodeId: node.id,
          pin,
          worldX: node.x + pin.x,
          worldY: node.y + pin.y,
        });
      }
    }
    return map;
  }, [graph.nodes, icMap]);

  const findNearestCompatiblePin = useCallback(
    (
      worldX: number,
      worldY: number,
      draft: Pick<ActiveWireDraft, 'nodeId' | 'direction'>
    ) => {
      let best: { nodeId: string; pin: PinDef; worldX: number; worldY: number } | null =
        null;
      let bestDist = 22;
      for (const entry of pinWorldMap.values()) {
        if (entry.nodeId === draft.nodeId) continue;
        if (entry.pin.direction === draft.direction) continue;
        const dist = Math.hypot(entry.worldX - worldX, entry.worldY - worldY);
        if (dist < bestDist) {
          bestDist = dist;
          best = entry;
        }
      }
      return best;
    },
    [pinWorldMap]
  );

  const completeWireConnection = useCallback(
    (
      aNodeId: string,
      aPinId: string,
      aDir: 'input' | 'output',
      bNodeId: string,
      bPinId: string,
      bDir: 'input' | 'output',
      tap?: WireTap
    ) => {
      if (aNodeId === bNodeId || aDir === bDir) return;
      if (aDir === 'output') {
        onConnectPins(aNodeId, aPinId, bNodeId, bPinId, tap);
      } else {
        onConnectPins(bNodeId, bPinId, aNodeId, aPinId);
      }
    },
    [onConnectPins]
  );

  // Провода по id и позиции пинов — для вычисления отводов
  const wiresById = useMemo(() => {
    const m = new Map<string, Wire>();
    for (const w of graph.wires) m.set(w.id, w);
    return m;
  }, [graph.wires]);

  const pinPos = useCallback(
    (nodeId: string, pinId: string): Pt | undefined => {
      const e = pinWorldMap.get(`${nodeId}:${pinId}`);
      return e ? { x: e.worldX, y: e.worldY } : undefined;
    },
    [pinWorldMap]
  );

  /** Начать отвод от провода в точке t его кривой. */
  const startBranchDraft = useCallback(
    (wire: Wire, t: number) => {
      const ends = resolveWireEnds(wire, wiresById, pinPos);
      if (!ends) return;
      const tt = clampTapT(t);
      const p = bezierPoint(ends.start.x, ends.start.y, ends.end.x, ends.end.y, tt);
      setWireDraft({
        nodeId: wire.fromNodeId,
        pinId: wire.fromPinId,
        direction: 'output',
        startX: p.x,
        startY: p.y,
        curX: p.x,
        curY: p.y,
        tap: { wireId: wire.id, t: tt },
      });
    },
    [pinPos, wiresById]
  );

  // Wheel zoom centered at mouse cursor (native non-passive listener so preventDefault works cleanly)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      setViewport((prev) => {
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        const nextZoom = Math.min(2.2, Math.max(0.35, prev.zoom * factor));
        const scaleChange = nextZoom / prev.zoom;
        return {
          zoom: nextZoom,
          x: mouseX - (mouseX - prev.x) * scaleChange,
          y: mouseY - (mouseY - prev.y) * scaleChange,
        };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (wireDraft) {
      setWireDraft(null);
      return;
    }

    const isPanGesture =
      e.button === 1 || e.button === 2 || spacePressed || toolMode === 'pan';

    if (isPanGesture) {
      e.preventDefault();
      dragStateRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewport: { ...viewport },
        initialNodePositions: {},
        beforeGraph: graph,
        moved: false,
      };
      return;
    }

    if (e.button === 0) {
      const world = clientToWorld(e.clientX, e.clientY);
      if (!e.shiftKey) {
        onSelectNodes(new Set(), null);
      }
      setSelectionBox({
        startX: world.x,
        startY: world.y,
        curX: world.x,
        curY: world.y,
      });
      dragStateRef.current = {
        kind: 'marquee',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewport: { ...viewport },
        initialNodePositions: {},
        beforeGraph: graph,
        moved: false,
      };
    }
  };

  const handleNodePointerDown = useCallback(
    (e: React.PointerEvent, nodeId: string) => {
      if (e.button !== 0 || spacePressed || toolMode === 'pan') return;
      e.stopPropagation();

      let nextSelection = new Set(selectedNodeIds);
      if (e.shiftKey) {
        if (nextSelection.has(nodeId)) {
          nextSelection.delete(nodeId);
        } else {
          nextSelection.add(nodeId);
        }
        onSelectNodes(nextSelection, null);
      } else if (!nextSelection.has(nodeId)) {
        nextSelection = new Set([nodeId]);
        onSelectNodes(nextSelection, null);
      }

      const initialNodePositions: Record<string, { x: number; y: number }> = {};
      for (const n of graph.nodes) {
        if (nextSelection.has(n.id)) {
          initialNodePositions[n.id] = { x: n.x, y: n.y };
        }
      }

      dragStateRef.current = {
        kind: 'nodes',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewport: { ...viewport },
        initialNodePositions,
        beforeGraph: graph,
        moved: false,
      };
    },
    [graph, onSelectNodes, selectedNodeIds, spacePressed, toolMode, viewport]
  );

  const handlePinPointerDown = useCallback(
    (e: React.PointerEvent, nodeId: string, pin: PinDef) => {
      e.stopPropagation();
      e.preventDefault();

      // Support click-to-complete wire if already drafting
      if (wireDraft) {
        if (wireDraft.nodeId !== nodeId && wireDraft.direction !== pin.direction) {
          completeWireConnection(
            wireDraft.nodeId,
            wireDraft.pinId,
            wireDraft.direction,
            nodeId,
            pin.id,
            pin.direction,
            wireDraft.tap
          );
          setWireDraft(null);
          return;
        }
      }

      const pinCoords = pinWorldMap.get(`${nodeId}:${pin.id}`);
      const sx = pinCoords ? pinCoords.worldX : 0;
      const sy = pinCoords ? pinCoords.worldY : 0;

      setWireDraft({
        nodeId,
        pinId: pin.id,
        direction: pin.direction,
        startX: sx,
        startY: sy,
        curX: sx,
        curY: sy,
      });
    },
    [completeWireConnection, pinWorldMap, wireDraft]
  );

  const handlePinPointerUp = useCallback(
    (e: React.PointerEvent, nodeId: string, pin: PinDef) => {
      if (!wireDraft) return;
      if (wireDraft.nodeId !== nodeId && wireDraft.direction !== pin.direction) {
        e.stopPropagation();
        completeWireConnection(
          wireDraft.nodeId,
          wireDraft.pinId,
          wireDraft.direction,
          nodeId,
          pin.id,
          pin.direction,
          wireDraft.tap
        );
        setWireDraft(null);
      }
    },
    [completeWireConnection, wireDraft]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (wireDraft) {
        const world = clientToWorld(e.clientX, e.clientY);
        const snapTarget = findNearestCompatiblePin(world.x, world.y, wireDraft);
        setWireDraft((prev) =>
          prev
            ? {
                ...prev,
                curX: snapTarget ? snapTarget.worldX : world.x,
                curY: snapTarget ? snapTarget.worldY : world.y,
              }
            : null
        );
        if (snapTarget) {
          setHoveredPinKey(`${snapTarget.nodeId}:${snapTarget.pin.id}`);
        } else {
          setHoveredPinKey(null);
        }
        return;
      }

      const drag = dragStateRef.current;
      if (!drag) return;

      if (drag.kind === 'pan') {
        const dx = e.clientX - drag.startClientX;
        const dy = e.clientY - drag.startClientY;
        setViewport({
          ...drag.startViewport,
          x: drag.startViewport.x + dx,
          y: drag.startViewport.y + dy,
        });
        return;
      }

      if (drag.kind === 'nodes') {
        const dx = (e.clientX - drag.startClientX) / viewport.zoom;
        const dy = (e.clientY - drag.startClientY) / viewport.zoom;
        if (Math.abs(dx) > 1.5 || Math.abs(dy) > 1.5) {
          drag.moved = true;
        }
        const updated: Record<string, { x: number; y: number }> = {};
        const step = snapToGrid ? 10 : 1;
        for (const [id, initPos] of Object.entries(drag.initialNodePositions)) {
          updated[id] = {
            x: Math.round((initPos.x + dx) / step) * step,
            y: Math.round((initPos.y + dy) / step) * step,
          };
        }
        onMoveNodesLive(updated);
        return;
      }

      if (drag.kind === 'marquee') {
        const world = clientToWorld(e.clientX, e.clientY);
        setSelectionBox((prev) =>
          prev ? { ...prev, curX: world.x, curY: world.y } : null
        );
      }
    },
    [
      clientToWorld,
      findNearestCompatiblePin,
      onMoveNodesLive,
      snapToGrid,
      viewport.zoom,
      wireDraft,
    ]
  );

  const finishPointerInteraction = useCallback(
    (clientX: number, clientY: number, shiftKey: boolean) => {
      if (wireDraft) {
        const world = clientToWorld(clientX, clientY);
        const snapTarget = findNearestCompatiblePin(world.x, world.y, wireDraft);
        if (snapTarget) {
          completeWireConnection(
            wireDraft.nodeId,
            wireDraft.pinId,
            wireDraft.direction,
            snapTarget.nodeId,
            snapTarget.pin.id,
            snapTarget.pin.direction,
            wireDraft.tap
          );
          setWireDraft(null);
          setHoveredPinKey(null);
        } else if (
          Math.hypot(world.x - wireDraft.startX, world.y - wireDraft.startY) > 14
        ) {
          // Released in empty space after dragging — cancel draft
          setWireDraft(null);
          setHoveredPinKey(null);
        }
      }

      const drag = dragStateRef.current;
      if (!drag) return;

      if (drag.kind === 'nodes' && drag.moved) {
        onMoveNodesCommit(drag.beforeGraph);
      }

      if (drag.kind === 'marquee' && selectionBox) {
        const minX = Math.min(selectionBox.startX, selectionBox.curX);
        const maxX = Math.max(selectionBox.startX, selectionBox.curX);
        const minY = Math.min(selectionBox.startY, selectionBox.curY);
        const maxY = Math.max(selectionBox.startY, selectionBox.curY);

        if (maxX - minX > 6 || maxY - minY > 6) {
          const enclosed = new Set<string>(shiftKey ? selectedNodeIds : []);
          for (const node of graph.nodes) {
            const geom = getNodeGeometry(node, icMap);
            const nx2 = node.x + geom.width;
            const ny2 = node.y + geom.height;
            if (nx2 >= minX && node.x <= maxX && ny2 >= minY && node.y <= maxY) {
              enclosed.add(node.id);
            }
          }
          onSelectNodes(enclosed, null);
        }
        setSelectionBox(null);
      }

      dragStateRef.current = null;
    },
    [
      clientToWorld,
      completeWireConnection,
      findNearestCompatiblePin,
      graph.nodes,
      icMap,
      onMoveNodesCommit,
      onSelectNodes,
      selectedNodeIds,
      selectionBox,
      wireDraft,
    ]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      finishPointerInteraction(e.clientX, e.clientY, e.shiftKey);
    },
    [finishPointerInteraction]
  );

  // Release stuck drag/pan/marquee/wireDraft if pointer is released outside canvas
  useEffect(() => {
    const onWindowPointerUp = (e: PointerEvent) => {
      if (!dragStateRef.current && !wireDraft) return;
      finishPointerInteraction(e.clientX, e.clientY, e.shiftKey);
    };
    const onWindowPointerCancel = () => {
      if (dragStateRef.current?.kind === 'nodes' && dragStateRef.current.moved) {
        onMoveNodesCommit(dragStateRef.current.beforeGraph);
      }
      dragStateRef.current = null;
      setSelectionBox(null);
      setWireDraft(null);
      setHoveredPinKey(null);
    };
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerCancel);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerCancel);
    };
  }, [finishPointerInteraction, onMoveNodesCommit, wireDraft]);

  const handleFitView = () => {
    if (graph.nodes.length === 0) {
      setViewport({ x: 40, y: 24, zoom: 1 });
      return;
    }
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of graph.nodes) {
      const g = getNodeGeometry(n, icMap);
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + g.width);
      maxY = Math.max(maxY, n.y + g.height);
    }
    const pad = 80;
    const contentW = Math.max(200, maxX - minX + pad * 2);
    const contentH = Math.max(200, maxY - minY + pad * 2);
    const zoom = Math.min(1.25, Math.max(0.4, Math.min(rect.width / contentW, rect.height / contentH)));
    const x = (rect.width - (maxX - minX) * zoom) / 2 - minX * zoom;
    const y = (rect.height - (maxY - minY) * zoom) / 2 - minY * zoom;
    setViewport({ x, y, zoom });
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData('application/logicflow-item');
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { type: ComponentType; icId?: string };
      const world = clientToWorld(e.clientX, e.clientY);
      const step = snapToGrid ? 10 : 1;
      const wx = Math.round((world.x - 42) / step) * step;
      const wy = Math.round((world.y - 24) / step) * step;
      onDropCatalogItem(parsed.type, wx, wy, parsed.icId);
    } catch {
      // Ignore malformed drop payload
    }
  };

  const gridStep = 20 * viewport.zoom;

  return (
    <div
      ref={containerRef}
      className={`canvas-workspace ${
        spacePressed || toolMode === 'pan' ? 'cursor-grab' : ''
      }`}
      style={{
        backgroundSize: `${gridStep}px ${gridStep}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={handleDrop}
    >
      {/* Transformed World Layer */}
      <div
        className="canvas-world"
        style={{
          transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
        }}
      >
        {/* SVG Wire Layer */}
        <svg className="wires-svg-layer">
          {graph.wires.map((wire) => {
            const ends = resolveWireEnds(wire, wiresById, pinPos);
            if (!ends) return null;

            const isHigh = Boolean(simulation.wireValues[wire.id]);
            const isOsc = simulation.oscillatingWires.has(wire.id);
            const isSelected = selectedWireId === wire.id;
            const d = buildBezierPath(ends.start.x, ends.start.y, ends.end.x, ends.end.y);

            return (
              <g
                key={wire.id}
                className={`wire-group ${isHigh ? 'high' : 'low'} ${
                  isSelected ? 'selected' : ''
                } ${isOsc ? 'oscillating' : ''}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  if (e.altKey && e.button === 0) {
                    // Alt + ЛКМ по проводу — потянуть отвод из этой точки
                    const w = clientToWorld(e.clientX, e.clientY);
                    startBranchDraft(
                      wire,
                      nearestT(ends.start.x, ends.start.y, ends.end.x, ends.end.y, w.x, w.y)
                    );
                    return;
                  }
                  onSelectNodes(new Set(), wire.id);
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onDeleteWire(wire.id);
                }}
              >
                {/* Wide transparent hit path for easy clicking */}
                <path d={d} className="wire-hit" />
                {isHigh && <path d={d} className="wire-glow" />}
                <path d={d} className="wire-core" />
                {/* Узел-точка в месте отвода */}
                {ends.tapped && (
                  <circle cx={ends.start.x} cy={ends.start.y} r={5} className="wire-junction" />
                )}
              </g>
            );
          })}

          {/* Ручка отвода на выделенном проводе: потянуть к пину входа */}
          {(() => {
            const sel = selectedWireId ? wiresById.get(selectedWireId) : undefined;
            if (!sel || wireDraft) return null;
            const ends = resolveWireEnds(sel, wiresById, pinPos);
            if (!ends) return null;
            const h = bezierPoint(ends.start.x, ends.start.y, ends.end.x, ends.end.y, 0.5);
            return (
              <g
                className="wire-tap-handle"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  startBranchDraft(sel, 0.5);
                }}
              >
                <title>Потяните к входу другого элемента, чтобы сделать отвод</title>
                <circle cx={h.x} cy={h.y} r={9} className="wire-tap-handle-ring" />
                <circle cx={h.x} cy={h.y} r={4.5} className="wire-tap-handle-dot" />
              </g>
            );
          })()}

          {/* Active Wire Draft */}
          {wireDraft && (
            <path
              d={
                wireDraft.direction === 'output'
                  ? buildBezierPath(
                      wireDraft.startX,
                      wireDraft.startY,
                      wireDraft.curX,
                      wireDraft.curY
                    )
                  : buildBezierPath(
                      wireDraft.curX,
                      wireDraft.curY,
                      wireDraft.startX,
                      wireDraft.startY
                    )
              }
              className="wire-draft"
            />
          )}

          {/* Rubber-band Selection Box */}
          {selectionBox && (
            <rect
              x={Math.min(selectionBox.startX, selectionBox.curX)}
              y={Math.min(selectionBox.startY, selectionBox.curY)}
              width={Math.abs(selectionBox.curX - selectionBox.startX)}
              height={Math.abs(selectionBox.curY - selectionBox.startY)}
              className="marquee-rect"
            />
          )}
        </svg>

        {/* Nodes Layer */}
        {graph.nodes.map((node) => (
          <NodeRenderer
            key={node.id}
            node={node}
            selected={selectedNodeIds.has(node.id)}
            pinValues={simulation.pinValues[node.id] ?? {}}
            icMap={icMap}
            hoveredPinKey={hoveredPinKey}
            activeWireStart={wireDraft}
            onNodePointerDown={handleNodePointerDown}
            onToggleSwitch={onToggleSwitch}
            onButtonPress={onButtonPress}
            onPinPointerDown={handlePinPointerDown}
            onPinPointerUp={handlePinPointerUp}
            onPinHover={setHoveredPinKey}
            onInspectIC={onInspectIC}
            onInspectInternal={onInspectInternal}
          />
        ))}
      </div>

      {/* Empty canvas hint */}
      {graph.nodes.length === 0 && (
        <div className="canvas-empty-hint">
          <h3>Холст пуст</h3>
          <p>
            Перетащите логические элементы из левой палитры или нажмите на любой
            компонент, чтобы добавить его на схему.
          </p>
        </div>
      )}

      {/* Oscillation banner */}
      {simulation.oscillating && (
        <div className="oscillation-banner">
          Обнаружена нестабильная обратная связь (генерация / осцилляция сигнала)
        </div>
      )}

      {/* Floating Viewport Controls */}
      <div className="canvas-hud">
        <div className="hud-segmented">
          <button
            type="button"
            className={toolMode === 'select' ? 'active' : ''}
            onClick={() => setToolMode('select')}
            title="Режим выделения и редактирования (V)"
          >
            <MousePointer2 size={15} />
          </button>
          <button
            type="button"
            className={toolMode === 'pan' ? 'active' : ''}
            onClick={() => setToolMode('pan')}
            title="Перемещение по холсту (или зажмите Пробел / Среднюю кнопку)"
          >
            <Hand size={15} />
          </button>
        </div>

        <button
          type="button"
          className={`hud-btn ${snapToGrid ? 'active' : ''}`}
          onClick={onToggleSnap}
          title="Привязка к сетке"
        >
          <Grid size={15} />
        </button>

        <div className="hud-zoom-bar">
          <button
            type="button"
            onClick={() =>
              setViewport((v) => ({ ...v, zoom: Math.max(0.35, v.zoom - 0.15) }))
            }
            title="Отдалить"
          >
            <ZoomOut size={15} />
          </button>
          <span
            className="zoom-pct"
            onClick={() => setViewport((v) => ({ ...v, zoom: 1 }))}
            title="Сбросить масштаб до 100%"
          >
            {Math.round(viewport.zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setViewport((v) => ({ ...v, zoom: Math.min(2.2, v.zoom + 0.15) }))
            }
            title="Приблизить"
          >
            <ZoomIn size={15} />
          </button>
          <button type="button" onClick={handleFitView} title="Вписать схему в экран">
            <Crosshair size={15} />
          </button>
        </div>
      </div>
    </div>
  );
};
