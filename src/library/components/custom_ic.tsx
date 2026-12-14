/*
 * ============================================================================
 *  ЭЛЕМЕНТ: ПОЛЬЗОВАТЕЛЬСКАЯ МИКРОСХЕМА (Custom IC)
 * ============================================================================
 *  «Микросхема», которую студент собирает сам из любой подсхемы
 *  (кнопка «Создать IC»): внутрь корпуса прячется целый граф из
 *  элементов, у корпуса остаются только входы (in_0, in_1...) и выходы
 *  (out_0...). Вложенность разрешена — IC можно класть внутрь другого IC
 *  (до 8 уровней, защита от бесконечной рекурсии — MAX_IC_DEPTH).
 *
 *  Это самый сложный элемент библиотеки: его логика — это «прозапустить
 *  внутреннюю схему». Движок передаёт для этого функцию ctx.simulateSubgraph.
 * ============================================================================
 */
import type { CSSProperties } from 'react';
import { ICDefinition, ICPinMap, PinDef } from '../../types/circuit';
import { ComponentDefinition } from '../types';

/** Максимальная глубина вложенности микросхем (IC внутри IC внутри IC...). */
const MAX_IC_DEPTH = 8;

/** Высота шапки корпуса микросхемы (пины всегда раскладываются ниже неё). */
const IC_HEADER_HEIGHT = 26;

/* Раскладка входов/выходов IC-корпуса по высоте тела под шапкой, с равными отступами. */
function buildICGeometry(def?: ICDefinition) {
  if (!def) {
    return { width: 132, height: 74, pins: [] as PinDef[] };
  }
  const maxSides = Math.max(def.inputs.length, def.outputs.length, 1);
  const bodyHeight = Math.max(48, maxSides * 24 + 16);
  const height = IC_HEADER_HEIGHT + bodyHeight;

  const maxLeft = Math.max(0, ...def.inputs.map((i) => i.label.length));
  const maxRight = Math.max(0, ...def.outputs.map((o) => o.label.length));
  const width = Math.max(132, Math.min(200, (maxLeft + maxRight) * 7 + 58));

  const bodyTop = IC_HEADER_HEIGHT + 6;
  const bodyUsable = height - bodyTop - 6;
  const pins: PinDef[] = [];

  const place = (maps: ICPinMap[], direction: 'input' | 'output') => {
    const spacing = bodyUsable / Math.max(maps.length, 1);
    maps.forEach((m, idx) => {
      const y = Math.round(bodyTop + spacing * idx + spacing / 2);
      pins.push({
        id: m.pinId,
        label: m.label,
        direction,
        x: direction === 'input' ? 0 : width,
        y,
      });
    });
  };

  place(def.inputs, 'input');
  place(def.outputs, 'output');
  return { width, height, pins };
}

export const customIcDef: ComponentDefinition = {
  /* 1. МЕТАДАННЫЕ */
  type: 'CUSTOM_IC',
  name: 'Моя микросхема (IC)',
  shortLabel: 'IC',
  category: 'custom',
  description:
    'Пользовательская интегральная микросхема, собранная из своей схемы',
  help: {
    // «Справочник»: как работает + видео по теме
    principle: [
      'Пользовательская микросхема: ваша подсхема упаковывается в корпус',
      'с пинами in_N (входы, с Switch/кнопок) и out_N (выходы — с LED',
      'и наблюдаемых пинов сумматоров). Внутрь IC можно вкладывать другие',
      'IC (до 8 уровней). Двойной клик по корпусу на холсте открывает',
      'внутреннюю схему.'
    ].join(' '),
    videos: [
      { title: 'Поиск: как устроены цифровые микросхемы', url: 'https://www.youtube.com/results?search_query=%D0%B8%D0%BD%D1%82%D0%B5%D0%B3%D1%80%D0%B0%D0%BB%D1%8C%D0%BD%D1%8B%D0%B5+%D0%BC%D0%B8%D0%BA%D1%80%D0%BE%D1%81%D1%85%D0%B5%D0%BC%D1%8B+%D0%BB%D0%BE%D0%B3%D0%B8%D0%BA%D0%B0' },
      { title: 'Поиск: иерархия в схемотехнике', url: 'https://www.youtube.com/results?search_query=%D0%B8%D0%B5%D1%80%D0%B0%D1%80%D1%85%D0%B8%D1%87%D0%B5%D1%81%D0%BA%D0%BE%D0%B5+%D0%BF%D1%80%D0%BE%D0%B5%D0%BA%D1%82%D0%B8%D1%80%D0%BE%D0%B2%D0%B0%D0%BD%D0%B8%D0%B5+%D1%81%D1%85%D0%B5%D0%BC' },
    ],
  },

  /* 2. ГЕОМЕТРИЯ: зависит от определения конкретной IC (сколько пинов) */
  getGeometry: (node, icMap) =>
    buildICGeometry(
      node.icId && icMap && Object.prototype.hasOwnProperty.call(icMap, node.icId)
        ? icMap[node.icId]
        : undefined
    ),

  /* 3. ЛОГИКА: запустить внутреннюю схему и снять значения с выходов */
  evaluate: (node, inputs, state, ctx) => {
    const def =
      node.icId && Object.prototype.hasOwnProperty.call(ctx.icMap, node.icId)
        ? ctx.icMap[node.icId]
        : undefined;
    if (!def || ctx.depth >= MAX_IC_DEPTH) {
      return {}; // определения нет или слишком глубокая вложенность
    }

    // 1) Подготовить узлы внутренней схемы: берём состояния, сохранённые
    //    прошлым тактом (prevSub), а при первом запуске — стартовые из
    //    определения IC. Копия глубокая: у вложенных IC есть свои состояния.
    const prevSub = state.subcircuit;
    const subNodes = def.graph.nodes.map((subNode) => {
      const saved = prevSub?.nodeStates[subNode.id] ?? subNode.state;
      return {
        ...subNode,
        state: saved ? (structuredClone(saved) as typeof subNode.state) : {},
      };
    });

    // 2) Записать сигналы с пинов корпуса во внутренние источники
    const subNodeById = new Map(subNodes.map((n) => [n.id, n]));
    for (const inp of def.inputs) {
      const target = subNodeById.get(inp.sourceNodeId);
      if (target) {
        target.state = {
          ...target.state,
          value: Boolean(inputs[inp.pinId]),
        };
      }
    }

    // 3) Симулировать внутреннюю схему (рекурсивный вызов движка)
    const subResult = ctx.simulateSubgraph(
      { nodes: subNodes, wires: def.graph.wires },
      prevSub?.pinOutputs,
      ctx.depth + 1,
      ctx.isColdStart
    );

    if (subResult.oscillating) {
      ctx.reportOscillation?.();
    }

    // 4) Запомнить внутренние состояния для следующего такта
    state.subcircuit = {
      nodeStates: subResult.nodeStates,
      pinOutputs: subResult.pinValues,
    };

    // 5) Снять результаты с внутренних элементов на пины корпуса
    //    (у LED сигнал на пине 'in', у сумматора — на 's'/'cout';
    //     старые IC без sourcePinId читаются как раньше — с пина 'in')
    const outputs: Record<string, boolean> = {};
    for (const out of def.outputs) {
      outputs[out.pinId] = Boolean(
        subResult.pinValues[out.sourceNodeId]?.[out.sourcePinId ?? 'in']
      );
    }
    return outputs;
  },

  /* 4. РЕНДЕР: аккуратный корпус микросхемы; двойной клик — просмотр схемы */
  RenderBody: ({ node, pinValues, pins, selected, icMap, onInspectIC }) => {
    const def =
      node.icId && Object.prototype.hasOwnProperty.call(icMap, node.icId)
        ? icMap[node.icId]
        : undefined;
    const accent = def?.color || '#0ea5e9';
    return (
      <div
        className="node-card ic-card"
        style={
          {
            '--ic-accent': accent,
            borderColor: selected ? '#38bdf8' : undefined,
          } as CSSProperties
        }
        onDoubleClick={(e) => {
          e.stopPropagation();
          if (node.icId && onInspectIC) onInspectIC(node.icId);
        }}
      >
        <div className="ic-header">
          <span className="ic-title-group">
            <span className="ic-dot" />
            <span className="ic-short">{def?.shortName || 'IC'}</span>
          </span>
          <span className="ic-chip-tag">IC</span>
        </div>
        {pins.map((p) => {
          const isHigh = Boolean(pinValues[p.id]);
          return (
            <span
              key={p.id}
              className={`ic-pin-lbl ${p.direction} ${isHigh ? 'is-high' : ''}`}
              style={{
                top: p.y,
                left: p.direction === 'input' ? 11 : undefined,
                right: p.direction === 'output' ? 11 : undefined,
              }}
            >
              {p.label}
            </span>
          );
        })}
      </div>
    );
  },
};
