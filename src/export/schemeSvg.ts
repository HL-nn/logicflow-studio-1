/*
 * ============================================================================
 *  ЭКСПОРТ СХЕМЫ В SVG ДЛЯ ОТЧЁТА (schemeSvg.ts)
 * ============================================================================
 *  Строит ЧИСТЫЙ векторный чертёж схемы: белый фон, чёрные линии,
 *  подписи — без тёмной темы и служебных кнопок холста. Именно такой
 *  рисунок можно вставить в пояснительную записку (Word отлично
 *  понимает SVG, а PNG получается растеризацией этого же SVG).
 *
 *  Как строится чертёж:
 *    1) вычисляем bounding box всех узлов (+ отступ);
 *    2) рисуем каждый корпус и его пины, спрашивая у элемента
 *       геометрию у библиотеки (getNodeGeometry) — тот же источник
 *       истины, что и у холста, поэтому чертёж совпадает со схемой;
 *    3) провода — кривые Безье, как на холсте (логика кривой
 *       повторяет CanvasWorkspace);
 *    4) логический уровень кодируется толщиной/цветом провода,
 *       но в спокойной «чертёжной» гамме.
 * ============================================================================
 */
import { CircuitGraph, ICDefinition } from '../types/circuit';
import { getNodeGeometry } from '../engine/catalog';
import { getDefinition } from '../library';
import { buildBezierPath, resolveWireEnds } from '../engine/wireGeometry';

/** Встроенный предохранитель: если кто-то впишет HTML в метку,
 *  он не выполнится и не сломает XML/SVG/Word. */
function esc(s: string): string {
  return s
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface SchemeSvgOptions {
  /** Заголовок над чертежом (например, «Рисунок 1 — Схема сумматора»). */
  title?: string;
  /** Подсветить проводники по текущим значениям симуляции. */
  wireValues?: Record<string, boolean>;
  /** false — брать позиции узлов как на холсте (по умолчанию включена
   *  автокомпоновка «входы | элементы | индикаторы» для читаемости). */
  autoLayout?: boolean;
  /** true — без белого фона и внешней рамки: чертёж вкладывается в лист
   *  с собственной рамкой (шаблон печати), двойная рамка не нужна. */
  bare?: boolean;
}

/**
 * АВТОКОМПОНОВКА ЧЕРТЕЖА ДЛЯ ОТЧЁТА.
 * На холсте элементы могут лежать как попало (их двигает студент).
 * Для отчёта важна читаемость: раскладываем заново — по колонкам
 * «входы | вентили/элементы | индикаторы» и вертикальными рядами.
 * Это простая эвристика (не силовая диаграмма), зато объясняется
 * на защите в двух предложениях.
 */
export function layoutForReport(graph: CircuitGraph): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();

  const inputs = graph.nodes.filter((n) =>
    n.type === 'SWITCH' || n.type === 'BUTTON' || n.type === 'CONST_1' || n.type === 'CONST_0'
  );
  const outputs = graph.nodes.filter((n) =>
    n.type === 'LED' || n.type === 'HEX_DISPLAY' || n.type === 'SEG7'
  );
  const clocks = graph.nodes.filter((n) => n.type === 'CLOCK');
  const middle = graph.nodes.filter(
    (n) => !inputs.includes(n) && !outputs.includes(n) && !clocks.includes(n) && n.type !== 'LABEL'
  );

  /* Шаг входов подстраивается: при 3+ входах разводим провода пошире
   * (шаг 120), чтобы линии к сумматору не сливались в пучок. */
  const inStep = inputs.length >= 3 ? 120 : 90;
  const MID_Y = 60; // верх средней колонки

  // Колонка 1: входы слева (сверху вниз)
  inputs.forEach((n, i) => positions.set(n.id, { x: 40, y: MID_Y + i * inStep }));
  // Тактовые генераторы — под входами тем же шагом
  clocks.forEach((n, i) =>
    positions.set(n.id, { x: 40, y: MID_Y + inputs.length * inStep + i * inStep })
  );
  // Колонка 2: обработка в середине — по одному в ряд (шаг 150),
  // провода к каждому элементу идут своим «ярусом», без пересечений
  const MID_X = 340;
  middle.forEach((n, i) => {
    positions.set(n.id, {
      x: MID_X,
      y: MID_Y + i * 150,
    });
  });
  // Колонка 3: индикаторы — вплотную к средней колонке (+220 от неё),
  // распределены по высоте средней колонки: без пустоты справа
  const OUT_X = middle.length > 0 ? MID_X + 220 : 420;
  const midH = Math.max(middle.length, 1) * 150;
  outputs.forEach((n, i) => {
    positions.set(n.id, {
      x: OUT_X,
      y: MID_Y + Math.round(((i + 0.5) * midH) / Math.max(outputs.length, 1)) - 24,
    });
  });
  // Заметки — куда просили (не двигаем)
  graph.nodes
    .filter((n) => n.type === 'LABEL')
    .forEach((n) => positions.set(n.id, { x: n.x, y: n.y }));

  return positions;
}

/**
 * Главная функция: граф + состояние -> строка SVG.
 * Возвращается строка (для .svg-файла и для растеризации в PNG).
 */
export function buildSchemeSvg(
  graph: CircuitGraph,
  icMap: Record<string, ICDefinition>,
  options: SchemeSvgOptions = {}
): string {
  const { title, wireValues, autoLayout = true, bare = false } = options;
  if (graph.nodes.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><text x="10" y="60" font-size="14">Схема пуста</text></svg>`;
  }

  // --- 0. Позиции узлов: автокомпоновка или как на холсте ---
  const pos = autoLayout ? layoutForReport(graph) : null;
  const nodeX = (n: CircuitGraph['nodes'][number]) => (pos ? pos.get(n.id)!.x : n.x);
  const nodeY = (n: CircuitGraph['nodes'][number]) => (pos ? pos.get(n.id)!.y : n.y);

  // --- 1. Bounding box по всем узлам ---
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const node of graph.nodes) {
    const g = getNodeGeometry(node, icMap);
    const nx = nodeX(node);
    const ny = nodeY(node);
    minX = Math.min(minX, nx);
    minY = Math.min(minY, ny);
    maxX = Math.max(maxX, nx + g.width);
    maxY = Math.max(maxY, ny + g.height);
  }
  const PAD = 60; // поля вокруг чертежа
  const TITLE_H = title ? 36 : 0;
  // сколько пояснений пойдёт в подвал — под них резервируем место
  const footnoteCount = graph.nodes.filter((n) => subCaption(n)).length;
  const FOOT_H = footnoteCount ? footnoteCount * 16 + 18 : 0;
  const width = maxX - minX + PAD * 2;
  const height = maxY - minY + PAD * 2 + TITLE_H + FOOT_H;

  const parts: string[] = [];

  // --- 2. Фон и рамка (чертёжный стиль) ---
  if (!bare) {
    parts.push(
      `<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff"/>`,
      `<rect x="8" y="8" width="${width - 16}" height="${height - 16}" fill="none" stroke="#111111" stroke-width="1.2"/>`
    );
  }
  if (title) {
    parts.push(
      `<text x="${width / 2}" y="${8 + 22}" text-anchor="middle" font-family="Times New Roman, serif" font-size="17" font-weight="bold" fill="#111111">${esc(title)}</text>`
    );
  }

  // Сдвиг координат: чертёж начинается от (PAD - minX, PAD - minY + TITLE_H)
  const ox = PAD - minX;
  const oy = PAD - minY + TITLE_H;
  const X = (v: number) => v + ox;
  const Y = (v: number) => v + oy;

  // --- 3. Провода (рисуем ПОД корпусами) ---
  // Та же геометрия, что на холсте (engine/wireGeometry): отводы начинаются
  // в точке на родительском проводе и помечаются узлом-точкой.
  const wiresById = new Map(graph.wires.map((w) => [w.id, w]));
  const nodesById = new Map(graph.nodes.map((n) => [n.id, n]));
  const pinPos = (nodeId: string, pinId: string) => {
    const node = nodesById.get(nodeId);
    if (!node) return undefined;
    const pin = getNodeGeometry(node, icMap).pins.find((p) => p.id === pinId);
    if (!pin) return undefined;
    return { x: X(nodeX(node) + pin.x), y: Y(nodeY(node) + pin.y) };
  };

  const junctions: string[] = [];
  for (const w of graph.wires) {
    const ends = resolveWireEnds(w, wiresById, pinPos);
    if (!ends) continue;

    const d = buildBezierPath(ends.start.x, ends.start.y, ends.end.x, ends.end.y);
    const on = wireValues ? Boolean(wireValues[w.id]) : undefined;
    // Логическая единица — чуть толще (графит), ноль — обычная линия
    const strokeW = on ? 2.4 : 1.8;
    parts.push(`<path d="${d}" fill="none" stroke="#111111" stroke-width="${strokeW}"/>`);
    if (ends.tapped) {
      junctions.push(`<circle cx="${ends.start.x}" cy="${ends.start.y}" r="3.4" fill="#111111"/>`);
    }
  }
  // точки узлов — поверх всех проводов
  parts.push(...junctions);

  // --- 4. Корпуса элементов ---
  for (const node of graph.nodes) {
    const g = getNodeGeometry(node, icMap);
    const def = getDefinition(node.type);
    const x = X(nodeX(node));
    const y = Y(nodeY(node));
    const cx = x + g.width / 2;

    const label = node.properties.label?.trim() || '';
    const name = def ? def.name.replace(/\s*\(.*?\)\s*/g, '') : node.type;

    if (node.type === 'LABEL') {
      // Текстовая заметка — просто текст на чертеже
      parts.push(
        `<text x="${x}" y="${y + 16}" font-family="Times New Roman, serif" font-size="14" font-style="italic" fill="#333333">${esc(node.properties.noteText || 'Комментарий')}</text>`
      );
      continue;
    }

    // Корпус: прямоугольник со скруглением, у вентилей — свой контур
    const isInverter = node.type === 'NOT' || node.type === 'BUFFER';
    if (def?.wrapperClass?.includes('gate-node')) {
      parts.push(drawGateBody(node, x, y, g.width, g.height));
    } else {
      parts.push(
        `<rect x="${x}" y="${y}" width="${g.width}" height="${g.height}" rx="6" fill="#f8fafc" stroke="#111111" stroke-width="1.5"/>`
      );
      // Подпись элемента внутри корпуса (первой строкой)
      const titleY = node.type === 'SEG7' || node.type === 'HEX_DISPLAY' ? y + 16 : y + 18;
      parts.push(
        `<text x="${cx}" y="${titleY}" text-anchor="middle" font-family="Times New Roman, serif" font-size="13" font-weight="bold" fill="#111111">${esc(node.type.replace('_FF', '-FF').replace('HALF_ADDER', '½SM').replace('FULL_ADDER', 'SM').replace('ENCODER', 'CD').replace('DECODER', 'DC'))}</text>`
      );
    }

    // Пины: кружок + подпись
    for (const p of g.pins) {
      const px = X(nodeX(node) + p.x);
      const py = Y(nodeY(node) + p.y);
      parts.push(
        `<circle cx="${px}" cy="${py}" r="3.4" fill="#ffffff" stroke="#111111" stroke-width="1.4"/>`
      );
      const isInput = p.direction === 'input';
      const tx = isInput ? px - 8 : px + 8;
      parts.push(
        `<text x="${tx}" y="${py + 4}" text-anchor="${isInput ? 'end' : 'start'}" font-family="Times New Roman, serif" font-size="12" fill="#111111">${esc(p.label)}</text>`
      );
    }

    // Метка элемента (A, B, Y...) над корпусом
    if (label) {
      parts.push(
        `<text x="${cx}" y="${y - 6}" text-anchor="middle" font-family="Times New Roman, serif" font-size="13" font-weight="bold" fill="#111111">${esc(label)}</text>`
      );
    }
    void isInverter; void name;
  }

  // --- 5. Подвал чертежа: пояснения к элементам (не наезжают на схему) ---
  const footnotes: string[] = [];
  for (const node of graph.nodes) {
    const sub = subCaption(node);
    if (sub) {
      const def = getDefinition(node.type);
      footnotes.push(`${def ? def.shortLabel : node.type}: ${sub}`);
    }
  }
  let footY = height - 26 - (footnotes.length ? footnotes.length * 16 : 0);
  for (const f of footnotes) {
    parts.push(
      `<text x="${PAD}" y="${footY}" font-family="Times New Roman, serif" font-size="11" fill="#444444">${esc(f)}</text>`
    );
    footY += 16;
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" ` +
    `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">\n` +
    parts.join('\n') +
    `\n</svg>`
  );
}

/** Контур вентиля по ANSI: треугольник, D-шка, ИЛИ-кривая. */
function drawGateBody(
  node: { type: string },
  x: number, y: number, w: number, h: number
): string {
  const inverted =
    node.type === 'NOT' || node.type === 'NAND' ||
    node.type === 'NOR' || node.type === 'XNOR';
  const shape =
    node.type === 'NOT' || node.type === 'BUFFER' ? 'triangle'
    : node.type === 'AND' || node.type === 'NAND' ? 'and'
    : 'or';
  const midY = y + h / 2;
  const topY = y + 6;
  const botY = y + h - 6;
  const rightX = inverted ? x + w - 20 : x + w - 12;
  const leftX = shape === 'or' ? x + 18 : x + 12;
  const s: string[] = [];
  const STROKE = '#111111';

  if (shape === 'triangle') {
    s.push(`<polygon points="${leftX},${topY} ${rightX},${midY} ${leftX},${botY}" fill="#f8fafc" stroke="${STROKE}" stroke-width="1.6"/>`);
  } else if (shape === 'and') {
    const mid = (leftX + rightX) / 2;
    s.push(`<path d="M ${leftX} ${topY} L ${mid} ${topY} A ${(rightX-leftX)/2} ${(botY-topY)/2} 0 0 1 ${mid} ${botY} L ${leftX} ${botY} Z" fill="#f8fafc" stroke="${STROKE}" stroke-width="1.6"/>`);
  } else {
    if (node.type === 'XOR' || node.type === 'XNOR') {
      s.push(`<path d="M ${leftX - 7} ${topY} Q ${leftX + 4} ${midY} ${leftX - 7} ${botY}" fill="none" stroke="${STROKE}" stroke-width="1.6"/>`);
    }
    s.push(`<path d="M ${leftX} ${topY} C ${leftX + 24} ${topY}, ${rightX - 14} ${topY + 4}, ${rightX} ${midY} C ${rightX - 14} ${botY - 4}, ${leftX + 24} ${botY}, ${leftX} ${botY} Q ${leftX + 11} ${midY} ${leftX} ${topY} Z" fill="#f8fafc" stroke="${STROKE}" stroke-width="1.6"/>`);
  }
  if (inverted) {
    s.push(`<circle cx="${rightX + 4.5}" cy="${midY}" r="4.2" fill="#ffffff" stroke="${STROKE}" stroke-width="1.6"/>`);
  }
  // короткая подпись внутри
  const GATE_SYMBOLS: Record<string, string> = {
    BUFFER: 'BUF',
    NOT: '1',
    AND: '&',
    NAND: '&',
    OR: '≥1',
    NOR: '≥1',
    XOR: '=1',
    XNOR: '=',
  };
  const sym = GATE_SYMBOLS[node.type] ?? node.type;
  s.push(`<text x="${(leftX + rightX) / 2}" y="${midY + 4}" text-anchor="middle" font-family="Times New Roman, serif" font-size="11" fill="#111111">${esc(sym)}</text>`);
  return s.join('\n');
}

/** Пояснение под элементом в отчёте (например, «S = A⊕B⊕Cin»). */
function subCaption(node: { type: string; properties?: { frequencyHz?: number } }): string {
  switch (node.type) {
    case 'HALF_ADDER': return 'S = A⊕B;  Cout = A·B';
    case 'FULL_ADDER': return 'S = A⊕B⊕Cin;  Cout = AB∨AC∨BC';
    case 'ENCODER': return 'Y0 = I1∨I3;  Y1 = I2∨I3';
    case 'DECODER': return 'Qi = 1 только на коде A1 A0 = i';
    case 'D_FF': return 'запись по фронту CLK';
    case 'JK_FF': return 'J=K=1 — счётный режим';
    case 'SR_FF': return 'тактируемый уровнем CLK';
    case 'CLOCK': return `f = ${node.properties?.frequencyHz ?? 1} Гц`;
    default: return '';
  }
}
