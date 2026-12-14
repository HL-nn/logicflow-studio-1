/*
 * ============================================================================
 *  ЭЛЕМЕНТ: КНОПКА БЕЗ ФИКСАЦИИ (Push Button)
 * ============================================================================
 *  Источник сигнала: подаёт логическую 1, пока кнопка удерживается нажатой
 *  (pointer down / up на холсте). Считается входом схемы, как и Switch,
 *  но автоподпись не назначает — у кнопки фиксированная метка BTN.
 * ============================================================================
 */
import { ComponentDefinition } from '../types';

export const buttonDef: ComponentDefinition = {
  /* 1. МЕТАДАННЫЕ */
  type: 'BUTTON',
  name: 'Кнопка (Push Button)',
  shortLabel: 'BTN',
  category: 'inputs',
  description: 'Подаёт логическую 1 пока кнопка удерживается нажатой',
  help: {
    // «Справочник»: как работает + видео по теме
    principle: [
      'Кнопка без фиксации: пока удерживаете её нажатой — на выходе 1,',
      'отпустили — 0. Удобна для коротких событий: ручной такт, импульс сброса.',
      'Как и Switch, считается входом схемы в таблице истинности.'
    ].join(' '),
    videos: [
      { title: 'Поиск: кнопка как источник логического сигнала', url: 'https://www.youtube.com/results?search_query=%D0%BA%D0%BD%D0%BE%D0%BF%D0%BA%D0%B0+%D0%BB%D0%BE%D0%B3%D0%B8%D1%87%D0%B5%D1%81%D0%BA%D0%B8%D0%B9+%D1%81%D0%B8%D0%B3%D0%BD%D0%B0%D0%BB+%D1%86%D0%B8%D1%84%D1%80%D0%BE%D0%B2%D0%BE%D0%B9' },
      { title: 'Поиск: основы цифровой логики', url: 'https://www.youtube.com/results?search_query=digital+logic+basics' },
    ],
  },
  defaultProps: { label: 'BTN' },

  /* 2. ГЕОМЕТРИЯ: один выход справа посередине */
  getGeometry: () => ({
    width: 84,
    height: 48,
    pins: [{ id: 'out', label: 'OUT', direction: 'output', x: 84, y: 24 }],
  }),

  /* 3. ЛОГИКА: выход = нажата ли кнопка сейчас */
  evaluate: (_node, _inputs, state) => ({ out: Boolean(state.value) }),
  coldStartPins: (_node, state) => ({ out: Boolean(state.value) }),

  /* 6. ФЛАГИ: тоже вход схемы (участвует в таблице истинности) */
  isInputSource: true,
  inspector: ['label'],

  /* 4. РЕНДЕР: моментальная кнопка, гаснет при отпускании */
  RenderBody: ({ node, onButtonPress }) => {
    const isPressed = Boolean(node.state?.value);
    return (
      <div className={`node-card button-card ${isPressed ? 'is-high' : ''}`}>
        <span className="node-top-tag">{node.properties.label || 'BTN'}</span>
        <button
          type="button"
          className={`momentary-btn ${isPressed ? 'pressed' : ''}`}
          onPointerDown={(e) => {
            e.stopPropagation();
            onButtonPress(node.id, true);
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            onButtonPress(node.id, false);
          }}
          onPointerLeave={() => {
            if (isPressed) onButtonPress(node.id, false);
          }}
          onPointerCancel={() => {
            if (isPressed) onButtonPress(node.id, false);
          }}
          title="Удерживайте для подачи логической 1"
        >
          <span className="momentary-cap" />
        </button>
      </div>
    );
  },
};
