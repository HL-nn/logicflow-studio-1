/*
 * ============================================================================
 *  БИБЛИОТЕКА ЭЛЕМЕНТОВ — ОПИСАНИЕ ЭЛЕМЕНТА (типы)
 * ============================================================================
 *  Главный интерфейс всей модульной системы.
 *
 *  ИДЕЯ ПРОСТА: каждый элемент схемы (переключатель, вентиль, триггер,
 *  сумматор...) описывается ОДНИМ файлом в папке components/.
 *  В файле лежит объект ComponentDefinition, который отвечает на все
 *  вопросы приложения об этом элементе:
 *
 *    1. МЕТАДАННЫЕ   — как элемент называется, в какой категории палитры;
 *    2. ГЕОМЕТРИЯ    — размер корпуса и где расположены пины (выводы);
 *    3. ЛОГИКА       — как элемент вычисляет выходы из входов (evaluate);
 *    4. РЕНДЕР       — как элемент выглядит на холсте (RenderBody);
 *    5. НАСТРОЙКИ    — какие поля показывать в инспекторе справа;
 *    6. ФЛАГИ        — чем элемент является для движка (вход схемы?
 *                       последовательностный? наблюдаемый выход?).
 *
 *  Движок (simulator.ts) и интерфейс (NodeRenderer.tsx) НЕ знают ни про
 *  один конкретный элемент — они лишь спрашивают у библиотеки:
 *  «дай мне определение по строке типа» и вызывают его поля.
 *  Поэтому новый элемент = один новый файл + одна строка в index.ts.
 * ============================================================================
 */
import React from 'react';
import {
  CircuitGraph,
  CircuitNode,
  ComponentCategory,
  ComponentType,
  ICDefinition,
  NodeProperties,
  NodeRuntimeState,
  PinDef,
  SimulationResult,
} from '../types/circuit';

/** Размеры корпуса элемента и расположение его пинов (в локальных координатах). */
export interface NodeGeometry {
  width: number;
  height: number;
  pins: PinDef[];
}

/** Контекст, который движок передаёт в evaluate() элемента. */
export interface EvaluateContext {
  /** Библиотека пользовательских микросхем (нужна только CUSTOM_IC). */
  icMap: Record<string, ICDefinition>;
  /** Текущая глубина вложенности микросхем (защита от бесконечной рекурсии). */
  depth: number;
  /** true, если это самый первый расчёт «с нуля» (без предыдущих состояний). */
  isColdStart: boolean;
  /** Функция движка для симуляции внутренностей микросхемы. */
  simulateSubgraph: (
    graph: CircuitGraph,
    prevPinOutputs?: Record<string, Record<string, boolean>>,
    depth?: number,
    forceColdStart?: boolean
  ) => SimulationResult;
  /** Сигнал движку о том, что внутренняя схема (CUSTOM_IC) осциллирует. */
  reportOscillation?: () => void;
}

/**
 * Какие настройки элемента показывать в инспекторе справа.
 * Каждая строка — один готовый блок настроек. Сами блоки нарисованы
 * в InspectorPanel.tsx; элемент лишь перечисляет, что ему нужно.
 */
export type InspectorField =
  | 'label' // текстовая метка (A, B, CLK...)
  | 'inputCount' // выбор числа входов вентиля (2/3/4)
  | 'ledColor' // цвет светодиода
  | 'frequency' // частота тактового генератора
  | 'noteText'; // текст текстовой заметки

/**
 * Как элемент раскрывается в логической формуле (анализатор analyzer.ts).
 * kind — операция над входами, inverted — добавить отрицание результата.
 * buffer означает «прозрачно подставить вход» (для NOT это буфер + инверсия).
 * Если поле не задано, анализатор покажет элемент «чёрным ящиком» по имени.
 */
export interface AstInfo {
  kind: 'and' | 'or' | 'xor' | 'buffer';
  inverted?: boolean;
}

/**
 * СПРАВКА ПО ЭЛЕМЕНТУ (для окна «Справочник»).
 * Требование научрука: «таблица истинности, справку, ссылки на ютуб
 * по каждой теме, чтобы раскрывались элементы». Лежит в файле самого
 * элемента — вместе с его логикой и внешним видом (принцип библиотеки).
 *
 *  principle — как работает, 2–4 предложения простым языком;
 *  table     — таблица истинности (вентили) или переходов (триггеры).
 *              У вентилей поле НЕ заполняется: таблица ГЕНЕРИРУЕТСЯ
 *              из их же evaluate() — один источник истины, без дублей;
 *  videos    — ссылки на YouTube по теме элемента. Ссылки ведут на
 *              поиск YouTube (results?search_query=...) — отдельные
 *              видео со временем удаляются, а поиск всегда находит
 *              актуальные материалы по теме.
 */
export interface HelpDoc {
  /** Как работает элемент — простыми словами. */
  principle: string;
  /** Таблица истинности/переходов (для вентилей генерируется сама). */
  table?: { columns: string[]; rows: string[][] };
  /** Видео по теме (YouTube). */
  videos: { title: string; url: string }[];
}

/** Всё, что передаётся в RenderBody элемента для отрисовки. */
export interface RenderContext {
  node: CircuitNode;
  /** Значения на пинах ЭТОГО элемента: pinId -> 0/1. */
  pinValues: Record<string, boolean>;
  /** Пины из геометрии (уже посчитаны, повторно считать не нужно). */
  pins: PinDef[];
  width: number;
  height: number;
  selected: boolean;
  icMap: Record<string, ICDefinition>;
  onToggleSwitch: (nodeId: string) => void;
  onButtonPress: (nodeId: string, pressed: boolean) => void;
  onInspectIC?: (icId: string) => void;
}

/** ОДНО описание элемента. Поля 1–6 соответствуют комментариям вверху файла. */
export interface ComponentDefinition {
  /* --- 1. МЕТАДАННЫЕ (палитра, инспектор, справка) --- */
  type: ComponentType;
  name: string;
  shortLabel: string;
  category: ComponentCategory;
  description: string;
  defaultProps?: NodeProperties;

  /* --- 2. ГЕОМЕТРИЯ: размеры и пины --- */
  getGeometry: (
    node: Pick<CircuitNode, 'type' | 'properties' | 'icId'>,
    icMap?: Record<string, ICDefinition>
  ) => NodeGeometry;

  /* --- 3. ЛОГИКА: как считать выходы --- */
  /** Возвращает значения на выходных пинах. Нет поля = у элемента нет выходов. */
  evaluate?: (
    node: CircuitNode,
    inputs: Record<string, boolean>,
    state: NodeRuntimeState,
    ctx: EvaluateContext
  ) => Record<string, boolean>;
  /** Начальные значения пинов при расчёте «с нуля» (для источников и триггеров). */
  coldStartPins?: (
    node: Pick<CircuitNode, 'type' | 'properties' | 'state'>,
    state: NodeRuntimeState
  ) => Record<string, boolean>;

  /* --- 6. ФЛАГИ ДЛЯ ДВИЖКА --- */
  /** Элемент — источник сигнала: вход схемы (таблица истинности, пины IC). */
  isInputSource?: boolean;
  /** Пины, которые считаются выходами всей схемы (таблица истинности, пины IC). */
  observedPins?: string[];
  /** Откуда брать подпись наблюдаемого пина: 'node' — метка элемента (LED),
   *  'pin' — подпись пина из геометрии (у сумматора это S и Cout). */
  observedLabelFrom?: 'node' | 'pin';
  /** Последовательностный элемент (clock, триггеры) — влияет на анализ схемы. */
  sequential?: boolean;
  /** Элемент «тикает» сам по себе (CLOCK) — планировщик App переключает его. */
  tickable?: boolean;
  /** Автоподпись при добавлении: 'input' — буквы A, B, C...; 'output' — Y, Y1... */
  autoLabel?: 'input' | 'output';

  /* --- 4. РЕНДЕР --- */
  /** Как рисовать «лицо» элемента (внутри общей рамки с пинами). */
  RenderBody: React.FC<RenderContext>;
  /** Доп. CSS-класс рамки (gate-node — вентили, is-label-node — заметка). */
  wrapperClass?: string;
  /** Рамка не фиксированного размера, а по содержимому (текстовая заметка). */
  freeSize?: boolean;

  /* --- 5. НАСТРОЙКИ В ИНСПЕКТОРЕ --- */
  inspector?: InspectorField[];

  /* --- ФОРМУЛЫ (анализатор) --- */
  ast?: AstInfo;

  /* --- 7. СПРАВКА (окно «Справочник»: принцип, таблица, видео) --- */
  help?: HelpDoc;
}

/** Подписи категорий палитры (в порядке вывода). */
export const CATEGORY_LABELS: Record<ComponentCategory, string> = {
  inputs: 'Источники сигнала',
  gates: 'Логические вентили',
  arithmetic: 'Арифметика',
  memory: 'Триггеры и память',
  outputs: 'Индикаторы и вывод',
  custom: 'Мои микросхемы (IC)',
  misc: 'Оформление',
};

/** Порядок категорий в палитре слева. */
export const CATEGORY_ORDER: ComponentCategory[] = [
  'inputs',
  'gates',
  'arithmetic',
  'memory',
  'outputs',
  'custom',
  'misc',
];
