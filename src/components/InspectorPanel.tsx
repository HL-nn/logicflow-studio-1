import React from 'react';
import { BookOpen, Copy, Cpu, ExternalLink, Info, Network, Package, Sliders, Trash2 } from 'lucide-react';
import { getNodeGeometry } from '../engine/catalog';
import { getDefinition, getInternalScheme } from '../library';
import {
  CircuitGraph,
  CircuitNode,
  ICDefinition,
  LedColor,
  NodeProperties,
  SimulationResult,
} from '../types/circuit';

export interface InspectorPanelProps {
  graph: CircuitGraph;
  simulation: SimulationResult;
  icMap: Record<string, ICDefinition>;
  selectedNodeIds: Set<string>;
  selectedWireId: string | null;
  onUpdateNodeProps: (nodeId: string, patch: Partial<NodeProperties>) => void;
  onDeleteSelection: () => void;
  onDuplicateSelection: () => void;
  onOpenCreateICFromSelection: () => void;
  onInspectIC: (icId: string) => void;
  /** Показать внутреннюю схему элемента на базовых вентилях. */
  onInspectInternal?: (nodeId: string) => void;
  /** Свернуть группу вентилей обратно в элемент (nodeId — любой вентиль группы). */
  onCollapseExpandedGroup?: (nodeId: string) => void;
  /** Открыть справочник на описании этого типа элемента. */
  onOpenHelpFor?: (type: string) => void;
}

const LED_COLORS: { key: LedColor; label: string; hex: string }[] = [
  { key: 'blue', label: 'Голубой', hex: '#38bdf8' },
  { key: 'emerald', label: 'Зелёный', hex: '#34d399' },
  { key: 'amber', label: 'Янтарный', hex: '#fbbf24' },
  { key: 'rose', label: 'Красный', hex: '#fb7185' },
  { key: 'violet', label: 'Фиолетовый', hex: '#a78bfa' },
];

const FREQUENCIES = [0.5, 1, 2, 4, 8, 10];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  graph,
  simulation,
  icMap,
  selectedNodeIds,
  selectedWireId,
  onUpdateNodeProps,
  onDeleteSelection,
  onDuplicateSelection,
  onOpenCreateICFromSelection,
  onInspectIC,
  onInspectInternal,
  onCollapseExpandedGroup,
  onOpenHelpFor,
}) => {
  const selectedNodes = graph.nodes.filter((n) => selectedNodeIds.has(n.id));
  const selectedWire = selectedWireId
    ? graph.wires.find((w) => w.id === selectedWireId) ?? null
    : null;

  if (selectedWire) {
    const isHigh = Boolean(simulation.wireValues[selectedWire.id]);
    const fromNode = graph.nodes.find((n) => n.id === selectedWire.fromNodeId);
    const toNode = graph.nodes.find((n) => n.id === selectedWire.toNodeId);
    return (
      <aside className="inspector-panel">
        <div className="inspector-header">
          <Sliders size={15} />
          <span>Свойства проводника</span>
        </div>
        <div className="inspector-body">
          <div className="prop-group">
            <label>Состояние линии</label>
            <div className={`signal-pill ${isHigh ? 'high' : 'low'}`}>
              Логический уровень: <strong>{isHigh ? '1 (HIGH)' : '0 (LOW)'}</strong>
            </div>
          </div>
          <div className="prop-group">
            <label>Маршрут сигнала</label>
            <div className="wire-route-box">
              <div>
                Источник: <strong>{fromNode?.properties.label || fromNode?.type}</strong> (
                {selectedWire.fromPinId})
              </div>
              <div>
                Приёмник: <strong>{toNode?.properties.label || toNode?.type}</strong> (
                {selectedWire.toPinId})
              </div>
            </div>
          </div>
          <button
            type="button"
            className="btn-danger full-w"
            onClick={onDeleteSelection}
          >
            <Trash2 size={14} /> Удалить проводник
          </button>
          <p className="hint-muted">
            Совет: двойной клик по любому проводу на холсте мгновенно удаляет его.
          </p>
          <p className="hint-muted">
            Отвод: потяните жёлтую ручку на проводе к входу другого элемента — сигнал разветвится
            (на проводе появится точка-узел). То же — Alt + ЛКМ с любой точки провода.
          </p>
        </div>
      </aside>
    );
  }

  if (selectedNodes.length > 1) {
    // Если в выделение попал вентиль из развёрнутого элемента —
    // всю его группу можно свернуть обратно одним нажатием
    const expandedNode = selectedNodes.find((n) => n.expandGroup);

    return (
      <aside className="inspector-panel">
        <div className="inspector-header">
          <Sliders size={15} />
          <span>Групповое выделение ({selectedNodes.length})</span>
        </div>
        <div className="inspector-body">
          <p className="hint-muted">
            Выделено элементов: <strong>{selectedNodes.length}</strong>. Вы можете
            перемещать их вместе, скопировать или упаковать в собственную
            микросхему.
          </p>
          <div className="inspector-actions-stack">
            {expandedNode && onCollapseExpandedGroup && (
              <button
                type="button"
                className="btn-primary full-w"
                onClick={() => onCollapseExpandedGroup(expandedNode.id)}
                title="Вентили, полученные развёрткой, снова собираются в один элемент"
              >
                <Package size={14} /> Свернуть в элемент «
                {getDefinition(expandedNode.expandGroup!.origin.type)?.shortLabel ??
                  expandedNode.expandGroup!.origin.type}
                »
              </button>
            )}
            <button
              type="button"
              className="btn-primary full-w"
              onClick={onOpenCreateICFromSelection}
            >
              <Cpu size={14} /> Упаковать в микросхему (IC)
            </button>
            <button
              type="button"
              className="btn-secondary full-w"
              onClick={onDuplicateSelection}
            >
              <Copy size={14} /> Дублировать (Ctrl+D)
            </button>
            <button
              type="button"
              className="btn-danger full-w"
              onClick={onDeleteSelection}
            >
              <Trash2 size={14} /> Удалить выделенное
            </button>
          </div>
        </div>
      </aside>
    );
  }

  if (selectedNodes.length === 1) {
    const node: CircuitNode = selectedNodes[0];
    const meta = getDefinition(node.type);
    const icDef =
      node.type === 'CUSTOM_IC' &&
      node.icId &&
      Object.prototype.hasOwnProperty.call(icMap, node.icId)
        ? icMap[node.icId]
        : undefined;
    const geom = getNodeGeometry(node, icMap);
    const pinValues = simulation.pinValues[node.id] ?? {};

    /* Какие блоки настроек показывать — решает сам элемент:
     * список inspector лежит в его файле в библиотеке. */
    const fields = meta?.inspector ?? [];
    const supportsLabel = fields.includes('label');
    const supportsInputCount = fields.includes('inputCount');

    return (
      <aside className="inspector-panel">
        <div className="inspector-header">
          <Sliders size={15} />
          <span>{icDef ? icDef.name : meta?.name || node.type}</span>
        </div>

        <div className="inspector-body">
          <p className="node-desc">
            {icDef
              ? icDef.description || 'Пользовательская интегральная микросхема'
              : meta?.description}
          </p>

          {supportsLabel && (
            <div className="prop-group">
              <label>Обозначение (метка вывода)</label>
              <input
                type="text"
                maxLength={14}
                value={node.properties.label ?? ''}
                onChange={(e) =>
                  onUpdateNodeProps(node.id, { label: e.target.value })
                }
                placeholder="Напр. A, B, Cin, S..."
              />
            </div>
          )}

          {fields.includes('noteText') && (
            <div className="prop-group">
              <label>Текст заметки на схеме</label>
              <textarea
                rows={3}
                value={node.properties.noteText ?? ''}
                onChange={(e) =>
                  onUpdateNodeProps(node.id, { noteText: e.target.value })
                }
              />
            </div>
          )}

          {supportsInputCount && (
            <div className="prop-group">
              <label>Количество входов вентиля</label>
              <div className="segmented-row">
                {([2, 3, 4] as const).map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    className={
                      (node.properties.inputCount ?? 2) === cnt ? 'active' : ''
                    }
                    onClick={() => onUpdateNodeProps(node.id, { inputCount: cnt })}
                  >
                    {cnt} входа
                  </button>
                ))}
              </div>
            </div>
          )}

          {fields.includes('ledColor') && (
            <div className="prop-group">
              <label>Цвет свечения индикатора</label>
              <div className="color-swatch-row">
                {LED_COLORS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className={`swatch-btn ${
                      (node.properties.ledColor ?? 'blue') === c.key ? 'active' : ''
                    }`}
                    style={{ background: c.hex }}
                    title={c.label}
                    onClick={() => onUpdateNodeProps(node.id, { ledColor: c.key })}
                  />
                ))}
              </div>
            </div>
          )}

          {fields.includes('frequency') && (
            <div className="prop-group">
              <label>Частота тактового генератора</label>
              <div className="freq-grid">
                {FREQUENCIES.map((hz) => (
                  <button
                    key={hz}
                    type="button"
                    className={
                      (node.properties.frequencyHz ?? 1) === hz ? 'active' : ''
                    }
                    onClick={() =>
                      onUpdateNodeProps(node.id, { frequencyHz: hz })
                    }
                  >
                    {hz} Гц
                  </button>
                ))}
              </div>
            </div>
          )}

          {geom.pins.length > 0 && (
            <div className="prop-group">
              <label>Состояние выводов в реальном времени</label>
              <div className="pins-monitor">
                {geom.pins.map((p) => {
                  const val = Boolean(pinValues[p.id]);
                  return (
                    <div key={p.id} className="pin-monitor-row">
                      <span>
                        {p.label}{' '}
                        <small>
                          ({p.direction === 'input' ? 'вход' : 'выход'})
                        </small>
                      </span>
                      <span className={`bit-chip ${val ? 'one' : 'zero'}`}>
                        {val ? '1' : '0'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="inspector-actions-stack">
            {onOpenHelpFor && (
              <button
                type="button"
                className="btn-secondary full-w"
                onClick={() => onOpenHelpFor(node.type)}
                title="Принцип работы, таблица истинности и видео по этому элементу"
              >
                <BookOpen size={14} /> Справка по элементу
              </button>
            )}
            {node.expandGroup && onCollapseExpandedGroup && (
              <button
                type="button"
                className="btn-secondary full-w"
                onClick={() => onCollapseExpandedGroup(node.id)}
                title="Вентили, полученные развёрткой, снова собираются в один элемент"
              >
                <Package size={14} /> Свернуть в элемент «
                {getDefinition(node.expandGroup.origin.type)?.shortLabel ??
                  node.expandGroup.origin.type}
                »
              </button>
            )}
            {onInspectInternal && getInternalScheme(node.type) && (
              <button
                type="button"
                className="btn-secondary full-w"
                onClick={() => onInspectInternal(node.id)}
                title="Из каких базовых вентилей собран элемент (двойной клик по нему — то же самое)"
              >
                <Network size={14} /> Показать внутреннюю схему (развернуть)
              </button>
            )}
            {node.type === 'CUSTOM_IC' && icDef && node.icId && (
              <button
                type="button"
                className="btn-secondary full-w"
                onClick={() => onInspectIC(node.icId!)}
              >
                <ExternalLink size={14} /> Открыть внутреннюю схему IC
              </button>
            )}
            <button
              type="button"
              className="btn-secondary full-w"
              onClick={onDuplicateSelection}
            >
              <Copy size={14} /> Дублировать узел
            </button>
            <button
              type="button"
              className="btn-danger full-w"
              onClick={onDeleteSelection}
            >
              <Trash2 size={14} /> Удалить элемент
            </button>
          </div>
        </div>
      </aside>
    );
  }

  return (
    <aside className="inspector-panel">
      <div className="inspector-header">
        <Info size={15} />
        <span>Сводка схемы</span>
      </div>
      <div className="inspector-body">
        <div className="stats-cards">
          <div className="stat-box">
            <span className="stat-num">{graph.nodes.length}</span>
            <span className="stat-lbl">Элементов</span>
          </div>
          <div className="stat-box">
            <span className="stat-num">{graph.wires.length}</span>
            <span className="stat-lbl">Проводников</span>
          </div>
        </div>

        <div className="prop-group">
          <label>Быстрые клавиши и управление</label>
          <ul className="shortcuts-list">
            <li>
              <kbd>ЛКМ по пину</kbd> Протянуть проводник
            </li>
            <li>
              <kbd>2× клик</kbd> Удалить проводник
            </li>
            <li>
              <kbd>Alt + ЛКМ по проводу</kbd> Отвод от провода к другому входу
            </li>
            <li>
              <kbd>Колесо</kbd> Масштабирование холста
            </li>
            <li>
              <kbd>Пробел + ЛКМ</kbd> Панорамирование
            </li>
            <li>
              <kbd>Ctrl+Z / Y</kbd> Отмена и повтор
            </li>
            <li>
              <kbd>Ctrl+C / V</kbd> Копировать и вставить
            </li>
            <li>
              <kbd>Delete</kbd> Удалить выделенное
            </li>
          </ul>
        </div>
      </div>
    </aside>
  );
};
