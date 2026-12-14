/*
 * ============================================================================
 *  РАЗВЁРТКА СЛОЖНОГО ЭЛЕМЕНТА НА ВЕНТИЛИ (expand.ts)
 * ============================================================================
 *  Строит по InternalScheme группу обычных вентилей (узлы + провода),
 *  которую App ставит на холст вместо «чёрного ящика». Внешние провода
 *  при этом перекидываются на вентили: вход элемента может идти на
 *  несколько вентилей, поэтому один внешний провод размножается.
 * ============================================================================
 */
import {
  CircuitGraph,
  CircuitNode,
  ExpandedGroupRef,
  Wire,
} from '../types/circuit';
import { getInternalScheme, InternalScheme, simulateInternalScheme } from '../library';

/** Шаги развёртки: вентили кладутся колонками и рядами. */
const EXPAND_COL_STEP = 240;
const EXPAND_ROW_STEP = 110;

export interface ExpandedGroup {
  nodes: CircuitNode[];
  wires: Wire[];
  /** id вентиля холста по id внутреннего вентиля (для перекидки проводов). */
  gateNodeId: Map<string, string>;
}

/** Схема → узлы и внутренние провода, привязанные к точке (originX, originY). */
export function buildExpandedGroup(
  scheme: InternalScheme,
  originX: number,
  originY: number,
  idFactory: (prefix: string) => string
): ExpandedGroup {
  const nodes: CircuitNode[] = scheme.gates.map((gate) => ({
    id: idFactory('node'),
    type: gate.type,
    x: originX + gate.col * EXPAND_COL_STEP,
    y: originY + gate.row * EXPAND_ROW_STEP,
    properties: gate.inputCount ? { inputCount: gate.inputCount } : {},
    state: { value: false, prevClk: false, invalid: false },
  }));

  const gateNodeId = new Map(scheme.gates.map((g, i) => [g.id, nodes[i].id]));

  const wires: Wire[] = scheme.wires.map((w) => ({
    id: idFactory('wire'),
    fromNodeId: gateNodeId.get(w.from)!,
    fromPinId: w.fromPin,
    toNodeId: gateNodeId.get(w.to)!,
    toPinId: w.toPin,
  }));

  return { nodes, wires, gateNodeId };
}

/**
 * Заменить в графе узел target на группу вентилей с сохранением внешних
 * проводов. Возвращает новый граф, исходный не меняется.
 */
export function replaceNodeWithExpandedGroup(
  graph: CircuitGraph,
  target: CircuitNode,
  scheme: InternalScheme,
  idFactory: (prefix: string) => string
): CircuitGraph {
  const group = buildExpandedGroup(scheme, target.x, target.y, idFactory);
  const { gateNodeId } = group;

  // Каждый вентиль помечаем: из какого элемента он получился (чтобы свернуть)
  const expandGroup: ExpandedGroupRef = {
    id: idFactory('grp'),
    // Копия исходного элемента — чтобы правки графа её не меняли
    origin: JSON.parse(JSON.stringify(target)),
    gateId: '', // у каждого вентиля свой, задаётся ниже
  };
  group.nodes = group.nodes.map((n, index) => ({
    ...n,
    expandGroup: { ...expandGroup, gateId: scheme.gates[index].id },
  }));

  const restNodes = graph.nodes.filter((n) => n.id !== target.id);
  const keptWires: Wire[] = [];
  const keptIds = new Set<string>();

  for (const wire of graph.wires) {
    // Сначала переподключаем начало провода, если он выходит из разворачиваемого элемента
    // (это также корректно обрабатывает петли обратной связи target -> target).
    let baseWire: Wire = { ...wire };
    if (baseWire.fromNodeId === target.id) {
      const source = scheme.outputs.find((o) => o.pinId === baseWire.fromPinId);
      if (!source) continue; // на эту ножку ничего не заходит — провод не нужен
      baseWire = {
        ...baseWire,
        fromNodeId: gateNodeId.get(source.nodeId)!,
        fromPinId: source.pin,
      };
    }

    // Вход элемента: сигнал уходит на каждый вентиль, куда идёт эта ножка
    if (baseWire.toNodeId === target.id) {
      const targets = scheme.inputs.filter((inp) => inp.pinId === baseWire.toPinId);
      targets.forEach((inp, index) => {
        // первый провод сохраняет свой id (выделение/состояние), остальные — новые
        const rewired: Wire = {
          ...baseWire,
          id: index === 0 ? baseWire.id : idFactory('wire'),
          toNodeId: gateNodeId.get(inp.nodeId)!,
          toPinId: inp.pin,
        };
        keptWires.push(rewired);
        keptIds.add(rewired.id);
      });
      continue;
    }

    keptWires.push(baseWire);
    keptIds.add(baseWire.id);
  }

  // Отводы, чей родительский провод исчез, становятся обычными проводами
  const fixedWires = keptWires.map((w) =>
    w.tapOf && !keptIds.has(w.tapOf) ? { ...w, tapOf: undefined, tapT: undefined } : w
  );

  return {
    nodes: [...restNodes, ...group.nodes],
    wires: [...fixedWires, ...group.wires],
  };
}

/**
 * Начальные значения пинов для вентилей только что развёрнутого элемента.
 * Без них новые вентили стартуют «в нулях», и защёлка триггера встала бы
 * в случайное состояние. Считаем внутреннюю схему с текущими сигналами
 * на ножках элемента — его состояние Q переходит в группу.
 */
export function seedPinsForExpandedGroup(
  graph: CircuitGraph,
  scheme: InternalScheme,
  elementPins: Record<string, boolean>,
  originNodeId?: string
): Record<string, Record<string, boolean>> {
  const { gatePins } = simulateInternalScheme(scheme, elementPins, elementPins);
  const seeds: Record<string, Record<string, boolean>> = {};
  for (const node of graph.nodes) {
    if (originNodeId && node.expandGroup?.origin.id !== originNodeId) continue;
    const gateId = node.expandGroup?.gateId;
    if (gateId && gatePins[gateId]) seeds[node.id] = gatePins[gateId];
  }
  return seeds;
}

/** Вентили, полученные из одного элемента (по любому вентилю группы). */
export function findExpandedGroupNodes(graph: CircuitGraph, nodeId: string): CircuitNode[] {
  const start = graph.nodes.find((n) => n.id === nodeId && n.expandGroup);
  if (!start) return [];
  return graph.nodes.filter((n) => n.expandGroup?.id === start.expandGroup!.id);
}

/**
 * Обратная операция: свернуть группу вентилей обратно в элемент.
 * Элемент возвращается на место левого верхнего угла группы (с тем же id,
 * свойствами и подписью, что были до развёртки). Провода:
 *  - входные провода группы снова приходят на ножки элемента
 *    (лишние копии, появившиеся при развёртке, убираются);
 *  - провода с его выходных вентилей снова выходят из выходных ножек.
 */
export function collapseExpandedGroup(graph: CircuitGraph, nodeId: string): CircuitGraph | null {
  const groupNodes = findExpandedGroupNodes(graph, nodeId);
  if (groupNodes.length === 0) return null;

  const ref = groupNodes[0].expandGroup!;
  const scheme = getInternalScheme(ref.origin.type);
  if (!scheme) return null;

  const groupId = new Set(groupNodes.map((n) => n.id));
  // Элемент ставим в левый верхний угол, который занимала группа
  const origin: CircuitNode = {
    ...ref.origin,
    x: Math.min(...groupNodes.map((n) => n.x)),
    y: Math.min(...groupNodes.map((n) => n.y)),
  };

  // Обратные карты «вентиля холста → ножка элемента», по внутреннему id вентиля
  const canvasIdOfGate = new Map(groupNodes.map((n) => [n.expandGroup!.gateId, n.id]));
  // canvasNodeId -> pin -> ножка элемента
  const inputPinOfGate = new Map<string, Map<string, string>>();
  // canvasNodeId -> ножка элемента
  const outputPinOfGate = new Map<string, string>();
  for (const inp of scheme.inputs) {
    const canvasId = canvasIdOfGate.get(inp.nodeId);
    if (!canvasId) continue;
    if (!inputPinOfGate.has(canvasId)) inputPinOfGate.set(canvasId, new Map());
    inputPinOfGate.get(canvasId)!.set(inp.pin, inp.pinId);
  }
  for (const out of scheme.outputs) {
    const canvasId = canvasIdOfGate.get(out.nodeId);
    if (!canvasId) continue;
    outputPinOfGate.set(canvasId, out.pinId);
  }

  // Набор внутренних проводов схемы, чтобы отличать их от пользовательских петель обратной связи
  const internalWireKeys = new Set(
    scheme.wires
      .map((w) => {
        const fromId = canvasIdOfGate.get(w.from);
        const toId = canvasIdOfGate.get(w.to);
        return fromId && toId ? `${fromId}:${w.fromPin}->${toId}:${w.toPin}` : null;
      })
      .filter((k): k is string => k !== null)
  );

  const restNodes = graph.nodes.filter((n) => !groupId.has(n.id));
  const keptWires: Wire[] = [];
  const keptIds = new Set<string>();
  // На ножку элемента может приходить только один провод: развёртка
  // размножила его по вентилям, при свёртке оставляем первый
  const connectedInputs = new Set<string>();

  for (const wire of graph.wires) {
    const fromInside = groupId.has(wire.fromNodeId);
    const toInside = groupId.has(wire.toNodeId);
    if (fromInside && toInside) {
      const key = `${wire.fromNodeId}:${wire.fromPinId}->${wire.toNodeId}:${wire.toPinId}`;
      if (internalWireKeys.has(key)) continue; // внутренний провод группы
      // Внешняя петля обратной связи (выход группы -> вход той же группы)
      const outPin = outputPinOfGate.get(wire.fromNodeId);
      const inPin = inputPinOfGate.get(wire.toNodeId)?.get(wire.toPinId);
      if (!outPin || wire.fromPinId !== 'out' || !inPin || connectedInputs.has(inPin)) continue;
      connectedInputs.add(inPin);
      keptWires.push({
        ...wire,
        fromNodeId: origin.id,
        fromPinId: outPin,
        toNodeId: origin.id,
        toPinId: inPin,
      });
      keptIds.add(wire.id);
      continue;
    }

    if (toInside) {
      // Внешний провод приходит на вход группы → возвращаем на ножку элемента
      const elementPin = inputPinOfGate.get(wire.toNodeId)?.get(wire.toPinId);
      if (!elementPin || connectedInputs.has(elementPin)) continue;
      connectedInputs.add(elementPin);
      keptWires.push({ ...wire, toNodeId: origin.id, toPinId: elementPin });
    } else if (fromInside) {
      // Внешний провод выходит из выходного вентиля группы → из ножки элемента
      const elementPin = outputPinOfGate.get(wire.fromNodeId);
      if (!elementPin || wire.fromPinId !== 'out') continue;
      keptWires.push({ ...wire, fromNodeId: origin.id, fromPinId: elementPin });
    } else {
      keptWires.push({ ...wire });
    }
    keptIds.add(wire.id);
  }

  // Отводы, чей родительский провод исчез, становятся обычными проводами
  const fixedWires = keptWires.map((w) =>
    w.tapOf && !keptIds.has(w.tapOf) ? { ...w, tapOf: undefined, tapT: undefined } : w
  );

  return { nodes: [...restNodes, origin], wires: fixedWires };
}
