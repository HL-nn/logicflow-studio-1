import { CircuitGraph, CircuitNode, ICDefinition } from '../types/circuit';
import { simulateCircuit } from './simulator';
import {
  getDefinition,
  getObservedPins,
  isInputSourceType,
  isSequentialType,
} from '../library';

export type FormulaNotation = 'math' | 'eng' | 'code';

export interface AnalyzedPin {
  nodeId: string;
  /** Пин узла, с которого снимается сигнал (у LED это 'in',
   *  у сумматора — 's' и 'cout'). */
  pinId: string;
  label: string;
}

export interface TruthTableRow {
  index: number;
  inputs: boolean[];
  outputs: boolean[];
  oscillating: boolean;
}

export interface OutputFormulaSet {
  outputNodeId: string;
  outputPinId: string;
  outputLabel: string;
  structural: Record<FormulaNotation, string>;
  sdnf: Record<FormulaNotation, string>;
  sknf: Record<FormulaNotation, string>;
  minimizedDnf: Record<FormulaNotation, string>;
}

export interface CircuitAnalysis {
  canBuildTable: boolean;
  reason?: string;
  hasSequentialElements: boolean;
  inputs: AnalyzedPin[];
  outputs: AnalyzedPin[];
  rows: TruthTableRow[];
  formulas: OutputFormulaSet[];
}

interface Operators {
  not: (expr: string, isAtom: boolean) => string;
  and: string;
  or: string;
  xor: string;
  trueConst: string;
  falseConst: string;
}

const NOTATION_OPS: Record<FormulaNotation, Operators> = {
  math: {
    not: (expr, isAtom) => (isAtom ? `¬${expr}` : `¬(${expr})`),
    and: ' ∧ ',
    or: ' ∨ ',
    xor: ' ⊕ ',
    trueConst: '1',
    falseConst: '0',
  },
  eng: {
    not: (expr, isAtom) => (isAtom ? `!${expr}` : `!(${expr})`),
    and: ' · ',
    or: ' + ',
    xor: ' ⊕ ',
    trueConst: '1',
    falseConst: '0',
  },
  code: {
    not: (expr, isAtom) => (isAtom ? `!${expr}` : `!(${expr})`),
    and: ' & ',
    or: ' | ',
    xor: ' ^ ',
    trueConst: '1',
    falseConst: '0',
  },
};

/**
 * Дедупликация подписей пинов: одинаковым именам добавляются суффиксы _2, _3.
 * Пустая подпись получает имя по шаблону fallbackPrefix + номер (X1, Y2...).
 */
function deduplicatePinLabels(
  pins: { nodeId: string; pinId: string; label: string }[],
  fallbackPrefix: string
): AnalyzedPin[] {
  const used = new Set<string>();
  return pins.map((pin, idx) => {
    const raw = (
      pin.label.trim() ||
      `${fallbackPrefix}${idx + 1}`
    ).replace(/\s+/g, '_');
    let candidate = raw;
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = `${raw}_${suffix++}`;
    }
    used.add(candidate);
    return { nodeId: pin.nodeId, pinId: pin.pinId, label: candidate };
  });
}

/** Есть ли в схеме последовательностные элементы (тактовые, триггеры)?
 *  Список типов не зашит — спрашиваем у библиотеки флаг sequential;
 *  микросхемы проверяем рекурсивно (триггер может быть внутри IC). */
function graphHasSequential(
  graph: CircuitGraph,
  icMap: Record<string, ICDefinition>,
  depth = 0
): boolean {
  if (depth > 8) return false;
  for (const n of graph.nodes) {
    if (isSequentialType(n.type)) {
      return true;
    }
    if (n.type === 'CUSTOM_IC' && n.icId && icMap[n.icId]) {
      if (graphHasSequential(icMap[n.icId].graph, icMap, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

interface ExprAst {
  kind: 'const' | 'var' | 'not' | 'and' | 'or' | 'xor' | 'state';
  value?: boolean;
  name?: string;
  args?: ExprAst[];
}

function formatAst(ast: ExprAst, notation: FormulaNotation, parentKind?: string): string {
  const ops = NOTATION_OPS[notation];
  switch (ast.kind) {
    case 'const':
      return ast.value ? ops.trueConst : ops.falseConst;
    case 'var':
    case 'state':
      return ast.name ?? '?';
    case 'not': {
      const inner = ast.args![0];
      const isAtom = inner.kind === 'var' || inner.kind === 'const' || inner.kind === 'state';
      return ops.not(formatAst(inner, notation), isAtom);
    }
    case 'and':
    case 'or':
    case 'xor': {
      const sep =
        ast.kind === 'and' ? ops.and : ast.kind === 'or' ? ops.or : ops.xor;
      const parts = (ast.args ?? []).map((child) =>
        formatAst(child, notation, ast.kind)
      );
      const joined = parts.join(sep);
      if (parentKind && parentKind !== ast.kind) {
        return `(${joined})`;
      }
      return joined;
    }
  }
}

function buildStructuralAst(
  graph: CircuitGraph,
  targetNodeId: string,
  targetPinId: string,
  inputLabelMap: Map<string, string>,
  icMap: Record<string, ICDefinition>,
  visited: Set<string>,
  depth = 0
): ExprAst {
  const wire = graph.wires.find(
    (w) => w.toNodeId === targetNodeId && w.toPinId === targetPinId
  );
  if (!wire) {
    // Пин без входящего провода: если это наблюдаемый выход самого
    // элемента (S/Cout сумматора), «назад» идти некуда — показываем
    // имя сигнала чёрного ящика (FA.S); иначе — константа 0.
    const selfNode = graph.nodes.find((n) => n.id === targetNodeId);
    const selfDef = selfNode ? getDefinition(selfNode.type) : undefined;
    if (selfNode && selfDef?.observedPins?.includes(targetPinId)) {
      const pinLabel =
        getObservedPins(selfNode).find((p) => p.pinId === targetPinId)
          ?.label ?? targetPinId.toUpperCase();
      return {
        kind: 'state',
        name: `${selfDef.shortLabel}.${pinLabel}`,
      };
    }
    return { kind: 'const', value: false };
  }

  const visitKey = `${depth}:${wire.fromNodeId}:${wire.fromPinId}`;
  if (visited.has(visitKey)) {
    return { kind: 'state', name: '[ОС]' };
  }

  const nextVisited = new Set(visited);
  nextVisited.add(visitKey);

  const srcNode = graph.nodes.find((n) => n.id === wire.fromNodeId);
  if (!srcNode) {
    return { kind: 'const', value: false };
  }

  /* Спрашиваем у библиотеки, чем является элемент-источник провода.
   * Раньше здесь был switch по всем типам; теперь правила общие: */
  const srcDef = getDefinition(srcNode.type);

  // 1) Источник сигнала (Switch, кнопка) — переменная формулы
  if (srcDef?.isInputSource) {
    return {
      kind: 'var',
      name: inputLabelMap.get(srcNode.id) ?? srcNode.properties.label ?? 'X',
    };
  }

  // 2) Константы
  if (srcNode.type === 'CONST_1') return { kind: 'const', value: true };
  if (srcNode.type === 'CONST_0') return { kind: 'const', value: false };

  // 3) Последовательностные (Clock, триггеры) — «переменная состояния»
  if (srcDef?.sequential) {
    const base = srcNode.properties.label?.trim() || srcDef.shortLabel;
    const pinSuffix =
      wire.fromPinId === 'nq' ? '(Q̄)' : wire.fromPinId === 'q' ? '(Q)' : '';
    return { kind: 'state', name: `${base}${pinSuffix}` };
  }

  // 4) Элемент с формулой (вентили): операция из def.ast над входами
  if (srcDef?.ast) {
    if (srcDef.ast.kind === 'buffer') {
      const child = buildStructuralAst(
        graph,
        srcNode.id,
        'in0',
        inputLabelMap,
        icMap,
        nextVisited,
        depth
      );
      return srcDef.ast.inverted ? { kind: 'not', args: [child] } : child;
    }
    const count = srcNode.properties.inputCount ?? 2;
    const children: ExprAst[] = [];
    for (let i = 0; i < count; i++) {
      children.push(
        buildStructuralAst(
          graph,
          srcNode.id,
          `in${i}`,
          inputLabelMap,
          icMap,
          nextVisited,
          depth
        )
      );
    }
    const core: ExprAst = { kind: srcDef.ast.kind, args: children };
    return srcDef.ast.inverted ? { kind: 'not', args: [core] } : core;
  }

  // 5) Остальное — обрабатывается ниже (CUSTOM_IC) либо «чёрный ящик»
  switch (srcNode.type) {
    case 'CUSTOM_IC': {
      const def = srcNode.icId ? icMap[srcNode.icId] : undefined;
      if (!def || depth >= 6) {
        return { kind: 'state', name: def?.shortName ?? 'IC' };
      }
      const outPin = def.outputs.find((o) => o.pinId === wire.fromPinId);
      if (!outPin) {
        return { kind: 'const', value: false };
      }
      // Build AST inside IC, then substitute IC's input variables with parent ASTs
      const subInputLabels = new Map<string, string>();
      const subAstByPlaceholder = new Map<string, ExprAst>();
      def.inputs.forEach((inp, idx) => {
        const placeholder = `__ICIN_${depth}_${idx}__`;
        subInputLabels.set(inp.sourceNodeId, placeholder);
        subAstByPlaceholder.set(
          placeholder,
          buildStructuralAst(
            graph,
            srcNode.id,
            inp.pinId,
            inputLabelMap,
            icMap,
            nextVisited,
            depth
          )
        );
      });

      const innerAst = buildStructuralAst(
        def.graph,
        outPin.sourceNodeId,
        outPin.sourcePinId ?? 'in',
        subInputLabels,
        icMap,
        new Set(),
        depth + 1
      );

      const substitute = (nodeAst: ExprAst): ExprAst => {
        if (nodeAst.kind === 'var' && nodeAst.name && subAstByPlaceholder.has(nodeAst.name)) {
          return subAstByPlaceholder.get(nodeAst.name)!;
        }
        if (nodeAst.args) {
          return { ...nodeAst, args: nodeAst.args.map(substitute) };
        }
        return nodeAst;
      };
      return substitute(innerAst);
    }
    default: {
      // Элемент без формулы (сумматор и подобные «чёрные ящики»).
      // Показываем честное имя сигнала — FA.S / HA.Cout, а не «0»:
      // канонические СДНФ/СКНФ и минимизация строятся по таблице истинности
      // и остаются корректными.
      const boxDef = getDefinition(srcNode.type);
      if (boxDef) {
        const pinLabel =
          getObservedPins(srcNode).find((p) => p.pinId === wire.fromPinId)
            ?.label ?? wire.fromPinId.toUpperCase();
        return { kind: 'state', name: `${boxDef.shortLabel}.${pinLabel}` };
      }
      return { kind: 'const', value: false };
    }
  }
}

// ---------------- Quine-McCluskey Boolean Minimization ----------------

interface Implicant {
  mask: string; // e.g. "1-01"
  minterms: Set<number>;
}

function countOnesInMask(mask: string): number {
  let c = 0;
  for (const ch of mask) {
    if (ch === '1') c++;
  }
  return c;
}

function combineMasks(a: string, b: string): string | null {
  let diffs = 0;
  let res = '';
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) {
      res += a[i];
    } else if (a[i] !== '-' && b[i] !== '-') {
      diffs++;
      if (diffs > 1) return null;
      res += '-';
    } else {
      return null;
    }
  }
  return diffs === 1 ? res : null;
}

function literalCount(mask: string): number {
  let c = 0;
  for (const ch of mask) {
    if (ch !== '-') c++;
  }
  return c;
}

export function minimizeQuineMcCluskey(
  numVars: number,
  minterms: number[]
): string[] | 'ZERO' | 'ONE' {
  const totalRows = 1 << numVars;
  if (minterms.length === 0) return 'ZERO';
  if (minterms.length === totalRows) return 'ONE';

  let currentGroup: Map<string, Implicant> = new Map();
  for (const m of minterms) {
    const bin = m.toString(2).padStart(numVars, '0');
    currentGroup.set(bin, { mask: bin, minterms: new Set([m]) });
  }

  const primeImplicants: Map<string, Implicant> = new Map();

  while (currentGroup.size > 0) {
    const buckets: Implicant[][] = Array.from({ length: numVars + 1 }, () => []);
    for (const imp of currentGroup.values()) {
      buckets[countOnesInMask(imp.mask)].push(imp);
    }

    const usedMasks = new Set<string>();
    const nextGroup: Map<string, Implicant> = new Map();

    for (let g = 0; g < numVars; g++) {
      for (const impA of buckets[g]) {
        for (const impB of buckets[g + 1]) {
          const merged = combineMasks(impA.mask, impB.mask);
          if (merged !== null) {
            usedMasks.add(impA.mask);
            usedMasks.add(impB.mask);
            const existing = nextGroup.get(merged);
            if (existing) {
              for (const m of impA.minterms) existing.minterms.add(m);
              for (const m of impB.minterms) existing.minterms.add(m);
            } else {
              nextGroup.set(merged, {
                mask: merged,
                minterms: new Set([...impA.minterms, ...impB.minterms]),
              });
            }
          }
        }
      }
    }

    for (const imp of currentGroup.values()) {
      if (!usedMasks.has(imp.mask)) {
        primeImplicants.set(imp.mask, imp);
      }
    }

    currentGroup = nextGroup;
  }

  const primes = Array.from(primeImplicants.values());
  const uncovered = new Set<number>(minterms);
  const selectedMasks: string[] = [];
  const selectedSet = new Set<string>();

  // 1. Essential prime implicants
  for (const m of minterms) {
    const covering = primes.filter((p) => p.minterms.has(m));
    if (covering.length === 1) {
      const essential = covering[0];
      if (!selectedSet.has(essential.mask)) {
        selectedSet.add(essential.mask);
        selectedMasks.push(essential.mask);
        for (const coveredM of essential.minterms) {
          uncovered.delete(coveredM);
        }
      }
    }
  }

  // 2. Cover remaining minterms choosing most coverage & fewest literals
  while (uncovered.size > 0) {
    let best: Implicant | null = null;
    let bestCoverCount = -1;
    let bestLiterals = Infinity;

    for (const p of primes) {
      if (selectedSet.has(p.mask)) continue;
      let count = 0;
      for (const m of p.minterms) {
        if (uncovered.has(m)) count++;
      }
      if (count === 0) continue;
      const lits = literalCount(p.mask);
      if (
        count > bestCoverCount ||
        (count === bestCoverCount && lits < bestLiterals)
      ) {
        best = p;
        bestCoverCount = count;
        bestLiterals = lits;
      }
    }

    if (!best) break;
    selectedSet.add(best.mask);
    selectedMasks.push(best.mask);
    for (const coveredM of best.minterms) {
      uncovered.delete(coveredM);
    }
  }

  return selectedMasks;
}

function formatImplicantMask(
  mask: string,
  varNames: string[],
  notation: FormulaNotation,
  wrapIfComposite: boolean
): string {
  const ops = NOTATION_OPS[notation];
  const literals: string[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === '1') {
      literals.push(varNames[i]);
    } else if (mask[i] === '0') {
      literals.push(ops.not(varNames[i], true));
    }
  }
  if (literals.length === 0) return ops.trueConst;
  if (literals.length === 1) return literals[0];
  const term = literals.join(ops.and);
  return wrapIfComposite ? `(${term})` : term;
}

function buildCanonicalSdnf(
  minterms: number[],
  varNames: string[],
  notation: FormulaNotation
): string {
  const ops = NOTATION_OPS[notation];
  if (minterms.length === 0) return ops.falseConst;
  const n = varNames.length;
  const terms = minterms.map((m) => {
    const bin = m.toString(2).padStart(n, '0');
    return formatImplicantMask(bin, varNames, notation, minterms.length > 1);
  });
  return terms.join(ops.or);
}

function buildCanonicalSknf(
  maxterms: number[],
  varNames: string[],
  notation: FormulaNotation
): string {
  const ops = NOTATION_OPS[notation];
  if (maxterms.length === 0) return ops.trueConst;
  const n = varNames.length;
  const clauses = maxterms.map((m) => {
    const bin = m.toString(2).padStart(n, '0');
    const lits: string[] = [];
    for (let i = 0; i < n; i++) {
      if (bin[i] === '0') {
        lits.push(varNames[i]);
      } else {
        lits.push(ops.not(varNames[i], true));
      }
    }
    if (lits.length === 1) return lits[0];
    const clause = lits.join(ops.or);
    return maxterms.length > 1 ? `(${clause})` : clause;
  });
  return clauses.join(ops.and);
}

export function analyzeCircuit(
  graph: CircuitGraph,
  icMap: Record<string, ICDefinition> = {}
): CircuitAnalysis {
  /* Входы схемы — элементы-источники (флаг isInputSource у Switch/Button). */
  const inputNodes = graph.nodes
    .filter((n) => isInputSourceType(n.type))
    .sort((a, b) => a.y - b.y || a.x - b.x);

  /* Выходы схемы — наблюдаемые пины элементов (флаг observedPins):
   * у светодиода это его вход 'in', у сумматоров — 's' и 'cout'. */
  const outputPins: { nodeId: string; pinId: string; label: string }[] = [];
  const nodesByPos = [...graph.nodes].sort(
    (a, b) => a.y - b.y || a.x - b.x
  );
  for (const node of nodesByPos) {
    for (const p of getObservedPins(node)) {
      outputPins.push({ nodeId: node.id, pinId: p.pinId, label: p.label });
    }
  }

  const inputs = deduplicatePinLabels(
    inputNodes.map((n) => ({
      nodeId: n.id,
      pinId: 'out',
      label: n.properties.label ?? '',
    })),
    'X'
  );
  const outputs = deduplicatePinLabels(outputPins, 'Y');
  const hasSequentialElements = graphHasSequential(graph, icMap);

  if (inputs.length === 0) {
    return {
      canBuildTable: false,
      reason:
        'На схеме нет входных элементов («Переключатель» или «Кнопка»). Добавьте входы для построения таблицы истинности.',
      hasSequentialElements,
      inputs,
      outputs,
      rows: [],
      formulas: [],
    };
  }

  if (outputs.length === 0) {
    return {
      canBuildTable: false,
      reason:
        'На схеме нет наблюдаемых выходов (светодиод LED или сумматор). Подключите хотя бы один выход для анализа схемы.',
      hasSequentialElements,
      inputs,
      outputs,
      rows: [],
      formulas: [],
    };
  }

  if (inputs.length > 8) {
    return {
      canBuildTable: false,
      reason: `Схема содержит ${inputs.length} входов (${2 ** inputs.length} комбинаций). Автоматическая генерация таблицы истинности ограничена 8 входами (256 строк).`,
      hasSequentialElements,
      inputs,
      outputs,
      rows: [],
      formulas: [],
    };
  }

  const inputLabelMap = new Map(inputs.map((inp) => [inp.nodeId, inp.label]));
  const varNames = inputs.map((i) => i.label);
  const numInputs = inputs.length;
  const totalRows = 1 << numInputs;
  const rows: TruthTableRow[] = [];

  for (let mask = 0; mask < totalRows; mask++) {
    const inputCombo: boolean[] = [];
    for (let bit = 0; bit < numInputs; bit++) {
      const isOne = Boolean((mask >> (numInputs - 1 - bit)) & 1);
      inputCombo.push(isOne);
    }

    const comboByNodeId = new Map<string, boolean>();
    inputs.forEach((inp, idx) => {
      comboByNodeId.set(inp.nodeId, inputCombo[idx]);
    });

    const testNodes: CircuitNode[] = graph.nodes.map((node) => ({
      ...node,
      state: comboByNodeId.has(node.id)
        ? { value: comboByNodeId.get(node.id)! }
        : { value: false, prevClk: false, invalid: false },
    }));

    const sim = simulateCircuit(
      { nodes: testNodes, wires: graph.wires },
      icMap,
      undefined,
      64
    );

    if (sim.oscillating) {
      return {
        canBuildTable: false,
        reason: 'Схема не стабилизируется при некоторых входных значениях. Таблица истинности не построена.',
        hasSequentialElements,
        inputs,
        outputs,
        rows: [],
        formulas: [],
      };
    }

    const outputValues = outputs.map((out) =>
      Boolean(sim.pinValues[out.nodeId]?.[out.pinId])
    );

    rows.push({
      index: mask,
      inputs: inputCombo,
      outputs: outputValues,
      oscillating: sim.oscillating,
    });
  }

  const notations: FormulaNotation[] = ['math', 'eng', 'code'];
  const formulas: OutputFormulaSet[] = outputs.map((out, outIdx) => {
    // Структурная формула: раскрываем цепочку от наблюдаемого пина
    // (у LED это его вход 'in', у сумматора — 's'/'cout')
    const ast = buildStructuralAst(
      graph,
      out.nodeId,
      out.pinId,
      inputLabelMap,
      icMap,
      new Set()
    );

    const minterms: number[] = [];
    const maxterms: number[] = [];
    for (const row of rows) {
      if (row.outputs[outIdx]) {
        minterms.push(row.index);
      } else {
        maxterms.push(row.index);
      }
    }

    const qmResult = minimizeQuineMcCluskey(numInputs, minterms);

    const structural = {} as Record<FormulaNotation, string>;
    const sdnf = {} as Record<FormulaNotation, string>;
    const sknf = {} as Record<FormulaNotation, string>;
    const minimizedDnf = {} as Record<FormulaNotation, string>;

    for (const notation of notations) {
      const ops = NOTATION_OPS[notation];
      structural[notation] = formatAst(ast, notation);
      sdnf[notation] = buildCanonicalSdnf(minterms, varNames, notation);
      sknf[notation] = buildCanonicalSknf(maxterms, varNames, notation);

      if (qmResult === 'ZERO') {
        minimizedDnf[notation] = ops.falseConst;
      } else if (qmResult === 'ONE') {
        minimizedDnf[notation] = ops.trueConst;
      } else {
        minimizedDnf[notation] = qmResult
          .map((implicant) =>
            formatImplicantMask(
              implicant,
              varNames,
              notation,
              qmResult.length > 1 && notation === 'code'
            )
          )
          .join(ops.or);
      }
    }

    return {
      outputNodeId: out.nodeId,
      outputPinId: out.pinId,
      outputLabel: out.label,
      structural,
      sdnf,
      sknf,
      minimizedDnf,
    };
  });

  return {
    canBuildTable: true,
    hasSequentialElements,
    inputs,
    outputs,
    rows,
    formulas,
  };
}
