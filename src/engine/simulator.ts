import {
  CircuitGraph,
  CircuitNode,
  ICDefinition,
  NodeRuntimeState,
  SimulationResult,
} from '../types/circuit';
import { getNodeGeometry } from './catalog';
import { EvaluateContext, getDefinition } from '../library';

function cloneNodeState(state?: NodeRuntimeState): NodeRuntimeState {
  if (!state) return {};
  return {
    value: state.value,
    prevClk: state.prevClk,
    invalid: state.invalid,
    subcircuit: state.subcircuit
      ? {
          nodeStates: Object.fromEntries(
            Object.entries(state.subcircuit.nodeStates).map(([k, v]) => [
              k,
              cloneNodeState(v),
            ])
          ),
          pinOutputs: Object.fromEntries(
            Object.entries(state.subcircuit.pinOutputs).map(([k, v]) => [
              k,
              { ...v },
            ])
          ),
        }
      : undefined,
  };
}

function recordEquals(
  a: Record<string, boolean> | undefined,
  b: Record<string, boolean>
): boolean {
  if (!a) return false;
  const keysB = Object.keys(b);
  if (Object.keys(a).length !== keysB.length) return false;
  for (const k of keysB) {
    if (Boolean(a[k]) !== Boolean(b[k])) return false;
  }
  return true;
}

/*
 * ============================================================================
 *  ВЫЧИСЛЕНИЕ ОДНОГО УЗЛА.
 *  Раньше здесь был switch на 18 типов. Теперь движок вообще НЕ ЗНАЕТ,
 *  какие бывают элементы: он спрашивает у библиотеки определение по
 *  строке типа и вызывает его функцию evaluate. Новые элементы работают
 *  здесь автоматически, без правки этого файла.
 * ============================================================================
 */
function evaluateNode(
  node: CircuitNode,
  inputs: Record<string, boolean>,
  state: NodeRuntimeState,
  ctx: EvaluateContext
): Record<string, boolean> {
  const def = getDefinition(node.type);
  if (!def?.evaluate) {
    // У элемента нет логики (индикаторы, заметки) или тип неизвестен.
    return {};
  }
  return def.evaluate(node, inputs, state, ctx);
}

export function simulateCircuit(
  graph: CircuitGraph,
  icMap: Record<string, ICDefinition> = {},
  prevPinValues?: Record<string, Record<string, boolean>>,
  maxIterations = 64,
  depth = 0,
  forceColdStart?: boolean
): SimulationResult {
  const nodeStates: Record<string, NodeRuntimeState> = {};
  const pinValues: Record<string, Record<string, boolean>> = {};

  for (const node of graph.nodes) {
    nodeStates[node.id] = cloneNodeState(node.state);
    if (prevPinValues?.[node.id]) {
      pinValues[node.id] = { ...prevPinValues[node.id] };
    } else {
      const geom = getNodeGeometry(node, icMap);
      const initialPins: Record<string, boolean> = {};
      for (const p of geom.pins) {
        initialPins[p.id] = false;
      }
      // Стартовые значения пинов: элемент сам говорит, с чего начать
      // (источники — их уровень, триггеры — сохранённое состояние Q).
      const def = getDefinition(node.type);
      if (def?.coldStartPins) {
        Object.assign(initialPins, def.coldStartPins(node, nodeStates[node.id]));
      }
      pinValues[node.id] = initialPins;
    }
  }

  const isColdStart = forceColdStart ?? !prevPinValues;
  let wireValues: Record<string, boolean> = {};
  let oscillating = false;
  let subOscillating = false;
  const recentChangedWires = new Set<string>();

  /*
   * Контекст для evaluate(): собирается ОДИН раз на весь расчёт.
   * Внутри — функция simulateSubgraph: так элемент CUSTOM_IC может
   * запустить свою внутреннюю схему, не создавая циклических импортов
   * (библиотека не импортирует движок, движок передаёт ей функцию).
   */
  const evaluateCtx: EvaluateContext = {
    icMap,
    depth,
    isColdStart,
    simulateSubgraph: (subGraph, prevPins, subDepth, subColdStart) =>
      simulateCircuit(subGraph, icMap, prevPins, 32, subDepth, subColdStart),
    reportOscillation: () => {
      subOscillating = true;
    },
  };

  for (let iter = 0; iter < maxIterations; iter++) {
    wireValues = {};
    subOscillating = false;

    const nodeInputs: Record<string, Record<string, boolean>> = {};
    for (const node of graph.nodes) {
      nodeInputs[node.id] = {};
    }

    for (const wire of graph.wires) {
      const val = Boolean(pinValues[wire.fromNodeId]?.[wire.fromPinId]);
      wireValues[wire.id] = val;
      if (nodeInputs[wire.toNodeId]) {
        nodeInputs[wire.toNodeId][wire.toPinId] = val;
      }
    }

    let changed = false;

    for (const node of graph.nodes) {
      const inputs = nodeInputs[node.id] ?? {};
      const stateBefore = JSON.stringify(nodeStates[node.id]);
      const outputs = evaluateNode(node, inputs, nodeStates[node.id], evaluateCtx);
      const stateAfter = JSON.stringify(nodeStates[node.id]);

      const mergedPins: Record<string, boolean> = {
        ...inputs,
        ...outputs,
      };

      if (!recordEquals(pinValues[node.id], mergedPins) || stateBefore !== stateAfter) {
        changed = true;
      }
      pinValues[node.id] = mergedPins;
    }

    if (iter >= maxIterations - 8) {
      for (const wire of graph.wires) {
        const afterVal = Boolean(pinValues[wire.fromNodeId]?.[wire.fromPinId]);
        if (wireValues[wire.id] !== afterVal) {
          recentChangedWires.add(wire.id);
        }
      }
    }

    if (!changed) {
      oscillating = false;
      break;
    }

    if (iter === maxIterations - 1) {
      oscillating = true;
    }
  }

  // Final wire sync with settled pin outputs
  for (const wire of graph.wires) {
    wireValues[wire.id] = Boolean(pinValues[wire.fromNodeId]?.[wire.fromPinId]);
  }

  const finalOscillating = oscillating || subOscillating;

  return {
    pinValues,
    wireValues,
    nodeStates,
    oscillating: finalOscillating,
    oscillatingWires: finalOscillating ? recentChangedWires : new Set<string>(),
  };
}

/** Applies updated runtime states back onto circuit nodes */
export function applySimulationStates(
  nodes: CircuitNode[],
  nodeStates: Record<string, NodeRuntimeState>
): CircuitNode[] {
  return nodes.map((node) => ({
    ...node,
    state: nodeStates[node.id] ?? node.state,
  }));
}
