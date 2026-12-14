/*
 * ============================================================================
 *  ВНУТРЕННИЕ СХЕМЫ СТАНДАРТНЫХ ЭЛЕМЕНТОВ («Развернуть схему»)
 * ============================================================================
 *  Сложный элемент (сумматор, шифратор, дешифратор) — это «чёрный ящик»,
 *  внутри которого стоит обычная схема из базовых вентилей. Здесь каждая
 *  такая схема описана ОДНИМ объектом InternalScheme:
 *
 *    gates    — базовые вентили и их положение на сетке (col, row);
 *    wires    — внутренние провода между вентилями;
 *    inputs   — какая ножка элемента на какой вход какого вентиля приходит
 *               (одна ножка может идти на несколько вентилей);
 *    outputs  — с какого вентиля сигнал снимается на ножку элемента.
 *
 *  По этому описанию окно InternalSchemeModal рисует схему, а функция
 *  buildExpandedGroup (expand.ts) умеет заменить элемент на холсте этой
 *  группой вентилей. Один источник — оба потребителя.
 * ============================================================================
 */

/** Типы вентилей, из которых разрешено собирать внутренние схемы. */
export type InternalGateType = 'AND' | 'OR' | 'XOR' | 'NOT' | 'NAND' | 'NOR';

/** Один вентиль внутренней схемы. Пины вентилей: in0..in3 (вход), out (выход). */
export interface InternalGate {
  id: string;
  type: InternalGateType;
  /** Колонка на сетке схемы (0 — крайние левые). */
  col: number;
  /** Ряд на сетке схемы (0 — верхний). */
  row: number;
  /** Число входов (у NOT всегда один). */
  inputCount?: 2 | 3 | 4;
}

/** Внутренний провод: с какого вентиля и пина — на какой вентиль и пин. */
export interface InternalWire {
  from: string;
  fromPin: string;
  to: string;
  toPin: string;
}

/** Ножка элемента → вход внутреннего вентиля (сигнал заходит в коробку). */
export interface InternalInput {
  /** id ножки элемента из его геометрии ('a', 'i2'...). */
  pinId: string;
  nodeId: string;
  pin: string;
}

/** Выход внутреннего вентиля → ножка элемента (сигнал выходит из коробки). */
export interface InternalOutput {
  pinId: string;
  nodeId: string;
  pin: string;
}

/** Полное описание внутренней схемы элемента. */
export interface InternalScheme {
  /** Формулы, которые реализует схема (показываются в окне). */
  formula: string;
  /** Пояснение на простых словах. */
  principle: string;
  gates: InternalGate[];
  wires: InternalWire[];
  inputs: InternalInput[];
  outputs: InternalOutput[];
}

/* --- ПОЛУСУММАТОР: S = A ⊕ B, Cout = A · B (двухвходовые XOR и AND) --- */
export const HALF_ADDER_SCHEME: InternalScheme = {
  formula: 'S = A ⊕ B;   Cout = A · B',
  principle:
    'Сумму даёт исключающее ИЛИ (1, когда биты разные), перенос — И (1, только когда оба бита 1).',
  gates: [
    { id: 'xor', type: 'XOR', col: 1, row: 0, inputCount: 2 },
    { id: 'and', type: 'AND', col: 1, row: 1, inputCount: 2 },
  ],
  wires: [],
  inputs: [
    { pinId: 'a', nodeId: 'xor', pin: 'in0' },
    { pinId: 'b', nodeId: 'xor', pin: 'in1' },
    { pinId: 'a', nodeId: 'and', pin: 'in0' },
    { pinId: 'b', nodeId: 'and', pin: 'in1' },
  ],
  outputs: [
    { pinId: 's', nodeId: 'xor', pin: 'out' },
    { pinId: 'cout', nodeId: 'and', pin: 'out' },
  ],
};

/* --- ПОЛНЫЙ СУММАТОР: два полусумматора + ИЛИ ---
 *  S    = A ⊕ B ⊕ Cin;
 *  Cout = A·B ∨ (A⊕B)·Cin.
 */
export const FULL_ADDER_SCHEME: InternalScheme = {
  formula: 'S = A ⊕ B ⊕ Cin;   Cout = A·B ∨ (A ⊕ B)·Cin',
  principle:
    'Два полусумматора и вентиль ИЛИ: первый складывает A и B, второй добавляет Cin; перенос получается, если перенос есть хотя бы на одном из них.',
  gates: [
    { id: 'xor1', type: 'XOR', col: 1, row: 0, inputCount: 2 },
    { id: 'and1', type: 'AND', col: 1, row: 1, inputCount: 2 },
    { id: 'xor2', type: 'XOR', col: 2, row: 0, inputCount: 2 },
    { id: 'and2', type: 'AND', col: 2, row: 1, inputCount: 2 },
    { id: 'or', type: 'OR', col: 3, row: 0, inputCount: 2 },
  ],
  wires: [
    { from: 'xor1', fromPin: 'out', to: 'xor2', toPin: 'in0' },
    { from: 'xor1', fromPin: 'out', to: 'and2', toPin: 'in0' },
    { from: 'and1', fromPin: 'out', to: 'or', toPin: 'in0' },
    { from: 'and2', fromPin: 'out', to: 'or', toPin: 'in1' },
  ],
  inputs: [
    { pinId: 'a', nodeId: 'xor1', pin: 'in0' },
    { pinId: 'b', nodeId: 'xor1', pin: 'in1' },
    { pinId: 'a', nodeId: 'and1', pin: 'in0' },
    { pinId: 'b', nodeId: 'and1', pin: 'in1' },
    { pinId: 'cin', nodeId: 'xor2', pin: 'in1' },
    { pinId: 'cin', nodeId: 'and2', pin: 'in1' },
  ],
  outputs: [
    { pinId: 's', nodeId: 'xor2', pin: 'out' },
    { pinId: 'cout', nodeId: 'or', pin: 'out' },
  ],
};

/* --- ШИФРАТОР 4→2: номер активного входа — двоичным кодом ---
 *  Y0 = I1 ∨ I3;   Y1 = I2 ∨ I3.
 *  У активной линии I1 код 01, у I2 — 10, у I3 — 11. Две ИЛИ-матрицы.
 */
export const ENCODER_SCHEME: InternalScheme = {
  formula: 'Y0 = I1 ∨ I3;   Y1 = I2 ∨ I3',
  principle:
    'Шифратор превращает номер активного входа в двоичный код: младший разряд Y0 единичен у входов 1 и 3, старший Y1 — у входов 2 и 3.',
  gates: [
    { id: 'or_y0', type: 'OR', col: 1, row: 0, inputCount: 2 },
    { id: 'or_y1', type: 'OR', col: 1, row: 1, inputCount: 2 },
  ],
  wires: [],
  inputs: [
    { pinId: 'i1', nodeId: 'or_y0', pin: 'in0' },
    { pinId: 'i3', nodeId: 'or_y0', pin: 'in1' },
    { pinId: 'i2', nodeId: 'or_y1', pin: 'in0' },
    { pinId: 'i3', nodeId: 'or_y1', pin: 'in1' },
  ],
  outputs: [
    { pinId: 'y0', nodeId: 'or_y0', pin: 'out' },
    { pinId: 'y1', nodeId: 'or_y1', pin: 'out' },
  ],
};

/* --- RS-ТРИГГЕР (тактируемый уровнем): защёлка на ИЛИ-НЕ ---
 *  EN_S = S · C;   EN_R = R · C;
 *  Q  = EN_R ↓ ¬Q;   ¬Q = EN_S ↓ Q  (↓ — ИЛИ-НЕ).
 *  Пока C = 0 — оба входа защёлки в 0, она хранит состояние.
 */
export const SR_FF_SCHEME: InternalScheme = {
  formula: 'EN_S = S·C;  EN_R = R·C;  Q = EN_R ↓ ¬Q;  ¬Q = EN_S ↓ Q',
  principle:
    'Два вентиля И пропускают S и R на защёлку только при C = 1. Защёлка — два ИЛИ-НЕ, замкнутых крест-накрест: каждый держит другой, поэтому состояние хранится, пока оба входа нулевые.',
  gates: [
    { id: 'en_s', type: 'AND', col: 0, row: 0, inputCount: 2 },
    { id: 'en_r', type: 'AND', col: 0, row: 2, inputCount: 2 },
    { id: 'q', type: 'NOR', col: 1, row: 0, inputCount: 2 },
    { id: 'nq', type: 'NOR', col: 2, row: 2, inputCount: 2 },
  ],
  wires: [
    { from: 'en_s', fromPin: 'out', to: 'nq', toPin: 'in0' },
    { from: 'en_r', fromPin: 'out', to: 'q', toPin: 'in0' },
    { from: 'q', fromPin: 'out', to: 'nq', toPin: 'in1' },
    { from: 'nq', fromPin: 'out', to: 'q', toPin: 'in1' },
  ],
  inputs: [
    { pinId: 's', nodeId: 'en_s', pin: 'in0' },
    { pinId: 'clk', nodeId: 'en_s', pin: 'in1' },
    { pinId: 'clk', nodeId: 'en_r', pin: 'in0' },
    { pinId: 'r', nodeId: 'en_r', pin: 'in1' },
  ],
  outputs: [
    { pinId: 'q', nodeId: 'q', pin: 'out' },
    { pinId: 'nq', nodeId: 'nq', pin: 'out' },
  ],
};

/* --- Общая часть D- и JK-триггера: D-триггер по фронту (master-slave на И-НЕ) ---
 *  Вентиль считается «активным», когда на его выходе 0 (логика И-НЕ).
 *  Поэтому вспомогательные вентили дают нужные нули:
 *    en_m  = ¬C ∨ RST — открыта первая защёлка (мастер);
 *    or_c  = C ∨ RST  — открыта вторая (ведомый);
 *    or_rst = ¬D ∨ RST — D, «стянутый» в ноль при сбросе;
 *    d_rst  = D ∧ ¬RST — тот же D, но на один вентиль позже or_rst.
 *  Вход мастера идёт через d_rst, поэтому при снятии сброса мастер
 *  успевает закрыться раньше, чем до него дойдёт D, — без гонки.
 */
const D_FF_CORE_GATES: InternalGate[] = [
  { id: 'or_c', type: 'OR', col: 0, row: 1, inputCount: 2 }, // C ∨ RST
  { id: 'inv_d', type: 'NOT', col: 0, row: 3 }, // ¬D
  { id: 'not_rst', type: 'NOT', col: 0, row: 5 }, // ¬RST
  { id: 'en_m', type: 'NAND', col: 1, row: 1, inputCount: 2 }, // ¬C ∨ RST
  { id: 'or_rst', type: 'OR', col: 1, row: 5, inputCount: 2 }, // ¬D ∨ RST
  { id: 'd_rst', type: 'NOT', col: 2, row: 2 }, // D ∧ ¬RST
  { id: 'm_s', type: 'NAND', col: 3, row: 0, inputCount: 2 }, // установка мастера
  { id: 'm_r', type: 'NAND', col: 3, row: 4, inputCount: 2 }, // сброс мастера
  { id: 'm_q', type: 'NAND', col: 4, row: 0, inputCount: 2 }, // защёлка мастера: Q
  { id: 'm_nq', type: 'NAND', col: 4, row: 4, inputCount: 2 }, // защёлка мастера: ¬Q
  { id: 's_s', type: 'NAND', col: 5, row: 0, inputCount: 3 }, // установка ведомого
  { id: 's_r', type: 'NAND', col: 5, row: 4, inputCount: 2 }, // сброс ведомого
  { id: 'q', type: 'NAND', col: 6, row: 0, inputCount: 2 }, // выход Q
  { id: 'nq', type: 'NAND', col: 6, row: 4, inputCount: 2 }, // выход ¬Q
];

const D_FF_CORE_WIRES: InternalWire[] = [
  // вспомогательные сигналы
  { from: 'not_rst', fromPin: 'out', to: 'en_m', toPin: 'in1' },
  { from: 'not_rst', fromPin: 'out', to: 's_s', toPin: 'in2' },
  { from: 'inv_d', fromPin: 'out', to: 'or_rst', toPin: 'in0' },
  { from: 'or_rst', fromPin: 'out', to: 'm_r', toPin: 'in1' },
  { from: 'or_rst', fromPin: 'out', to: 'd_rst', toPin: 'in0' },
  { from: 'd_rst', fromPin: 'out', to: 'm_s', toPin: 'in1' },
  { from: 'en_m', fromPin: 'out', to: 'm_s', toPin: 'in0' },
  { from: 'en_m', fromPin: 'out', to: 'm_r', toPin: 'in0' },
  { from: 'or_c', fromPin: 'out', to: 's_s', toPin: 'in1' },
  { from: 'or_c', fromPin: 'out', to: 's_r', toPin: 'in1' },
  // защёлка мастера — два И-НЕ крест-накрест
  { from: 'm_s', fromPin: 'out', to: 'm_q', toPin: 'in0' },
  { from: 'm_r', fromPin: 'out', to: 'm_nq', toPin: 'in0' },
  { from: 'm_q', fromPin: 'out', to: 'm_nq', toPin: 'in1' },
  { from: 'm_nq', fromPin: 'out', to: 'm_q', toPin: 'in1' },
  // ведомый повторяет выходы мастера, когда C = 1
  { from: 'm_q', fromPin: 'out', to: 's_s', toPin: 'in0' },
  { from: 'm_nq', fromPin: 'out', to: 's_r', toPin: 'in0' },
  // защёлка ведомого — два И-НЕ крест-накрест
  { from: 's_s', fromPin: 'out', to: 'q', toPin: 'in0' },
  { from: 'nq', fromPin: 'out', to: 'q', toPin: 'in1' },
  { from: 's_r', fromPin: 'out', to: 'nq', toPin: 'in0' },
  { from: 'q', fromPin: 'out', to: 'nq', toPin: 'in1' },
];

/** Внешние ножки, одинаковые для D- и JK-триггера (вход D у JK — с вентиля or_d). */
const D_FF_CORE_INPUTS: InternalInput[] = [
  { pinId: 'clk', nodeId: 'or_c', pin: 'in0' },
  { pinId: 'clk', nodeId: 'en_m', pin: 'in0' },
  { pinId: 'rst', nodeId: 'or_c', pin: 'in1' },
  { pinId: 'rst', nodeId: 'or_rst', pin: 'in1' },
  { pinId: 'rst', nodeId: 'not_rst', pin: 'in0' },
];

/* --- D-ТРИГГЕР: Q принимает D на фронте C (0 → 1); RST — асинхронный сброс ---
 *  Двухступенчатая схема (master-slave). Пока C = 0, первая защёлка (мастер)
 *  повторяет D, а вторая (ведомый) закрыта и хранит прежнее Q. Когда C
 *  становится 1, мастер закрывается, «замораживая» D, а ведомый открывается
 *  и передаёт это значение на выход. Поэтому Q меняется только по фронту.
 */
export const D_FF_SCHEME: InternalScheme = {
  formula: 'Q ← D на фронте C (0 → 1);  RST = 1 → Q = 0',
  principle:
    'Двухступенчатая схема на И-НЕ. Пока C = 0, первая защёлка повторяет вход D, а вторая закрыта и хранит прежнее Q. Когда C становится 1, первая защёлка закрывается, а вторая открывается и передаёт зафиксированное значение на выход.',
  gates: D_FF_CORE_GATES,
  wires: D_FF_CORE_WIRES,
  inputs: [
    { pinId: 'd', nodeId: 'inv_d', pin: 'in0' },
    ...D_FF_CORE_INPUTS,
  ],
  outputs: [
    { pinId: 'q', nodeId: 'q', pin: 'out' },
    { pinId: 'nq', nodeId: 'nq', pin: 'out' },
  ],
};

/* --- JK-ТРИГГЕР: D-триггер + комбинационная логика на входе ---
 *  D = J·¬Q ∨ ¬K·Q  — ровно таблица переходов JK:
 *  J = K = 0 → D = Q (хранение);  J = 1 → D = 1;  K = 1 → D = 0;  J = K = 1 → D = ¬Q (счёт).
 */
export const JK_FF_SCHEME: InternalScheme = {
  formula: 'D = J·¬Q ∨ ¬K·Q;  Q ← D на фронте C (0 → 1);  RST = 1 → Q = 0',
  principle:
    'JK-триггер собран из D-триггера: вентили перед его входом вычисляют D = J·¬Q ∨ ¬K·Q. При J = K = 1 на вход D попадает инверсия выхода — счётный режим.',
  gates: [
    { id: 'not_k', type: 'NOT', col: 0, row: 1 },
    { id: 'and_j', type: 'AND', col: 1, row: 0, inputCount: 2 },
    { id: 'and_k', type: 'AND', col: 1, row: 2, inputCount: 2 },
    { id: 'or_d', type: 'OR', col: 2, row: 1, inputCount: 2 },
    // ядро D-триггера сдвинуто на 3 колонки правее
    ...D_FF_CORE_GATES.map((g) => ({ ...g, col: g.col + 3 })),
  ],
  wires: [
    { from: 'not_k', fromPin: 'out', to: 'and_k', toPin: 'in0' },
    { from: 'and_j', fromPin: 'out', to: 'or_d', toPin: 'in0' },
    { from: 'and_k', fromPin: 'out', to: 'or_d', toPin: 'in1' },
    { from: 'or_d', fromPin: 'out', to: 'inv_d', toPin: 'in0' },
    // обратная связь: выход Q возвращается на логику входа
    { from: 'nq', fromPin: 'out', to: 'and_j', toPin: 'in1' },
    { from: 'q', fromPin: 'out', to: 'and_k', toPin: 'in1' },
    ...D_FF_CORE_WIRES,
  ],
  inputs: [
    { pinId: 'j', nodeId: 'and_j', pin: 'in0' },
    { pinId: 'k', nodeId: 'not_k', pin: 'in0' },
    ...D_FF_CORE_INPUTS,
  ],
  outputs: [
    { pinId: 'q', nodeId: 'q', pin: 'out' },
    { pinId: 'nq', nodeId: 'nq', pin: 'out' },
  ],
};

/* --- ДЕШИФРАТОР 2→4: двоичный код → одна активная линия ---
 *  Q0 = ¬A1·¬A0;  Q1 = ¬A1·A0;  Q2 = A1·¬A0;  Q3 = A1·A0.
 *  Два инвертора и четыре двухвходовых И (СДНФ каждого выхода).
 */
export const DECODER_SCHEME: InternalScheme = {
  formula: 'Q0 = ¬A1·¬A0;  Q1 = ¬A1·A0;  Q2 = A1·¬A0;  Q3 = A1·A0',
  principle:
    'Дешифратор — «обратный шифратор»: инверторы дают отрицания разрядов, а каждый выход — своё И, срабатывающее ровно на одном коде.',
  gates: [
    { id: 'not_a1', type: 'NOT', col: 0, row: 0 },
    { id: 'not_a0', type: 'NOT', col: 0, row: 1 },
    { id: 'q0', type: 'AND', col: 2, row: 0, inputCount: 2 },
    { id: 'q1', type: 'AND', col: 2, row: 1, inputCount: 2 },
    { id: 'q2', type: 'AND', col: 2, row: 2, inputCount: 2 },
    { id: 'q3', type: 'AND', col: 2, row: 3, inputCount: 2 },
  ],
  wires: [
    { from: 'not_a1', fromPin: 'out', to: 'q0', toPin: 'in0' },
    { from: 'not_a0', fromPin: 'out', to: 'q0', toPin: 'in1' },
    { from: 'not_a1', fromPin: 'out', to: 'q1', toPin: 'in0' },
    { from: 'not_a0', fromPin: 'out', to: 'q2', toPin: 'in1' },
  ],
  inputs: [
    { pinId: 'a1', nodeId: 'not_a1', pin: 'in0' },
    { pinId: 'a0', nodeId: 'not_a0', pin: 'in0' },
    { pinId: 'a0', nodeId: 'q1', pin: 'in1' },
    { pinId: 'a1', nodeId: 'q2', pin: 'in0' },
    { pinId: 'a1', nodeId: 'q3', pin: 'in0' },
    { pinId: 'a0', nodeId: 'q3', pin: 'in1' },
  ],
  outputs: [
    { pinId: 'q0', nodeId: 'q0', pin: 'out' },
    { pinId: 'q1', nodeId: 'q1', pin: 'out' },
    { pinId: 'q2', nodeId: 'q2', pin: 'out' },
    { pinId: 'q3', nodeId: 'q3', pin: 'out' },
  ],
};

/** Все внутренние схемы по строке типа элемента. */
export const INTERNAL_SCHEMES: Record<string, InternalScheme> = {
  HALF_ADDER: HALF_ADDER_SCHEME,
  FULL_ADDER: FULL_ADDER_SCHEME,
  ENCODER: ENCODER_SCHEME,
  DECODER: DECODER_SCHEME,
  SR_FF: SR_FF_SCHEME,
  D_FF: D_FF_SCHEME,
  JK_FF: JK_FF_SCHEME,
};

/** Есть ли у элемента внутренняя схема на вентилях? */
export function getInternalScheme(type: string): InternalScheme | undefined {
  return INTERNAL_SCHEMES[type];
}

/** Результат расчёта внутренней схемы. */
export interface InternalSimulation {
  /** Значение на выходе каждого внутреннего вентиля (по его id). */
  gateOutputs: Record<string, boolean>;
  /** Значения на выходных ножках элемента. */
  outputs: Record<string, boolean>;
  /** Все пины каждого вентиля (входы и выход) — нужно, чтобы сохранить
   *  состояние при развёртке элемента на холсте. */
  gatePins: Record<string, Record<string, boolean>>;
}

/**
 * Расчёт схемы: возвращает сигнал на каждом вентиле и на выходных ножках.
 *
 * previousState — состояние всех вентилей с ПРЕДЫДУЩЕГО расчёта (поле
 * gateOutputs). Оно обязательно для триггеров: между двумя фронтами тактового
 * сигнала внутренняя защёлка должна помнить, что на неё «записалось».
 * Если переданы только выходные ножки (Q, ¬Q) или ничего — это холодный
 * старт: схема сначала «прогревается» при C = 0 (защёлки принимают состояние,
 * согласованное с текущими входами и выходом Q), затем считается как обычно.
 *
 * Вентили внутри одного прохода обновляются последовательно, и сразу отдают
 * сигнал дальше (а не все разом по старым значениям): иначе два вентиля
 * защёлки, включённые накрест, меняются в такт и «звенят».
 */
export function simulateInternalScheme(
  scheme: InternalScheme,
  inputValues: Record<string, boolean>,
  previousState: Record<string, boolean> = {}
): InternalSimulation {
  // Мягкий старт: ключи-ножки (q, nq) дополняем до состояния всех вентилей
  const hasFullState = scheme.gates.every((g) => g.id in previousState);
  let state = previousState;
  if (!hasFullState) {
    // на выходных вентилях стартуем с текущих Q / ¬Q элемента
    for (const out of scheme.outputs) {
      if (out.pinId in previousState) state = { ...state, [out.nodeId]: Boolean(previousState[out.pinId]) };
    }
    if (inputValues.clk) {
      // При C = 1 мастер закрыт и хранит то, что записалось в Q последним
      // фронтом, поэтому защёлка мастера стартует с того же значения
      const masterSeeded = 'm_q' in previousState || !('q' in state)
        ? state
        : { ...state, m_q: Boolean(previousState.q), m_nq: Boolean(previousState.nq) };
      const warm = runInternalPasses(scheme, inputValues, masterSeeded);
      state = warm.gateOutputs;
    }
  }
  return runInternalPasses(scheme, inputValues, state);
}

/** Проходы по схеме до стабилизации (входы фиксируются, обратные связи живые). */
function runInternalPasses(
  scheme: InternalScheme,
  inputValues: Record<string, boolean>,
  startOutputs: Record<string, boolean>
): InternalSimulation {
  // Входы каждого вентиля: nodeId -> pin -> значение
  const gateInputs: Record<string, Record<string, boolean>> = {};
  const inputsOf = (nodeId: string) => (gateInputs[nodeId] ??= {});

  for (const inp of scheme.inputs) inputsOf(inp.nodeId)[inp.pin] = Boolean(inputValues[inp.pinId]);

  // Стартовые выходы вентилей — с прошлого расчёта
  const gateOutputs: Record<string, boolean> = {};
  for (const gate of scheme.gates) gateOutputs[gate.id] = Boolean(startOutputs[gate.id]);

  // Провода по источнику: выход вентиля сразу уходит на его приёмники
  const wiresFrom: Record<string, InternalWire[]> = {};
  for (const w of scheme.wires) (wiresFrom[w.from] ??= []).push(w);

  // Обратные связи изначально несут текущие выходы — иначе первый
  // проход «не знает» хранимое состояние и сбрасывает его
  for (const w of scheme.wires) inputsOf(w.to)[w.toPin] = gateOutputs[w.from];
  // ...кроме входных ножек элемента — они всегда снаружи
  for (const inp of scheme.inputs) inputsOf(inp.nodeId)[inp.pin] = Boolean(inputValues[inp.pinId]);

  const maxPasses = scheme.gates.length * 4 + 8;
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (const gate of scheme.gates) {
      const ins = gateInputs[gate.id] ?? {};
      const usedCount = gate.type === 'NOT' ? 1 : gate.inputCount ?? 2;
      const values: boolean[] = [];
      for (let i = 0; i < usedCount; i++) values.push(Boolean(ins[`in${i}`]));
      const value = applyInternalGate(gate.type, values);
      if (gateOutputs[gate.id] !== value) changed = true;
      gateOutputs[gate.id] = value;
      for (const w of wiresFrom[gate.id] ?? []) {
        if (inputsOf(w.to)[w.toPin] !== value) changed = true;
        inputsOf(w.to)[w.toPin] = value;
      }
    }
    if (!changed) break;
  }

  const outputs: Record<string, boolean> = {};
  for (const out of scheme.outputs) outputs[out.pinId] = Boolean(gateOutputs[out.nodeId]);

  const gatePins: Record<string, Record<string, boolean>> = {};
  for (const gate of scheme.gates) {
    gatePins[gate.id] = { ...(gateInputs[gate.id] ?? {}), out: Boolean(gateOutputs[gate.id]) };
  }
  return { gateOutputs, outputs, gatePins };
}

/** Логика базового вентиля по списку значений на его входах. */
function applyInternalGate(type: InternalGateType, values: boolean[]): boolean {
  switch (type) {
    case 'AND': return values.every(Boolean);
    case 'OR': return values.some(Boolean);
    case 'XOR': return values.filter(Boolean).length % 2 === 1;
    case 'NOT': return !values[0];
    case 'NAND': return !values.every(Boolean);
    case 'NOR': return !values.some(Boolean);
  }
}
