/*
 * ============================================================================
 *  ЭКСПОРТ ЛИСТА ПО ШАБЛОНУ (ExportSheetModal.tsx)
 * ============================================================================
 *  Выбор шаблона (встроенные + свои), заполнение полей, предпросмотр листа
 *  и скачивание в PNG / JPEG / WebP / Visio (.vsdx) / SVG.
 *  Здесь только интерфейс: сборка листа — в export/print/*.
 * ============================================================================
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy, Download, FilePlus2, LayoutTemplate, Pencil, Printer, Trash2, Upload, X,
} from 'lucide-react';
import { CircuitGraph, ICDefinition } from '../../types/circuit';
import { composeSheet, exportSheet } from '../../export/print/exportSheet';
import { DPI_OPTIONS, getFormatInfo, SHEET_FORMATS, SheetFormat } from '../../export/print/formats';
import { defaultFields, FIELD_DEFS } from '../../export/print/paper';
import { sheetPixelSize } from '../../export/print/rasterSheet';
import { cloneTemplate, createBlankTemplate, usedFieldKeys } from '../../export/print/templateModel';
import {
  allTemplates, deleteTemplate, exportTemplateFile, loadCustomTemplates, loadExportPrefs,
  parseTemplateFile, saveExportPrefs, upsertTemplate,
} from '../../export/print/templateStore';
import { ExportFields, PrintTemplate } from '../../export/print/types';
import { TemplateEditorModal } from './TemplateEditorModal';
import './print.css';

/** Эти поля запоминаем между сеансами (название схемы и дата — нет). */
const PERSISTENT_FIELDS = ['org', 'author', 'reviewer', 'group', 'doc_code'];

interface Props {
  graph: CircuitGraph;
  icMap: Record<string, ICDefinition>;
  projectName: string;
  wireValues?: Record<string, boolean>;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const ExportSheetModal: React.FC<Props> = ({
  graph, icMap, projectName, wireValues, onClose, onToast,
}) => {
  const prefs = useMemo(() => loadExportPrefs(), []);
  const [custom, setCustom] = useState<PrintTemplate[]>(() => loadCustomTemplates());
  const [templateId, setTemplateId] = useState(prefs.templateId);
  const [format, setFormat] = useState<SheetFormat>(prefs.format);
  const [dpi, setDpi] = useState(prefs.dpi);
  const [quality, setQuality] = useState(prefs.quality);
  const [autoLayout, setAutoLayout] = useState(prefs.autoLayout);
  const [fields, setFields] = useState<ExportFields>(() => {
    const base = defaultFields(projectName);
    // запомненные поля поверх значений по умолчанию (пустые не затирают)
    for (const [k, v] of Object.entries(prefs.fields)) {
      if (typeof v === 'string' && v !== '') base[k] = v;
    }
    return base;
  });
  const [editing, setEditing] = useState<PrintTemplate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  const templates = useMemo(() => allTemplates(custom), [custom]);
  const template = templates.find((t) => t.id === templateId) ?? templates[0];
  const info = getFormatInfo(format);
  const usedKeys = useMemo(() => usedFieldKeys(template), [template]);

  // Запоминаем выбор пользователя
  useEffect(() => {
    const persistent: ExportFields = {};
    for (const k of PERSISTENT_FIELDS) if (fields[k]) persistent[k] = fields[k];
    saveExportPrefs({ templateId: template.id, format, dpi, quality, autoLayout, fields: persistent });
  }, [template.id, format, dpi, quality, autoLayout, fields]);

  // Предпросмотр: тот же SVG, из которого потом делается файл
  const preview = useMemo(() => {
    try {
      const sheet = composeSheet({ graph, icMap, template, fields, wireValues, autoLayout });
      return {
        url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sheet.svg),
        widthMm: sheet.widthMm,
        heightMm: sheet.heightMm,
      };
    } catch {
      return null;
    }
  }, [graph, icMap, template, fields, wireValues, autoLayout]);

  const px = preview ? sheetPixelSize(preview.widthMm, preview.heightMm, dpi) : null;

  const handleExport = async () => {
    setBusy(true);
    setError(null);
    try {
      const name = await exportSheet({
        graph, icMap, projectName, template, fields, format, dpi, quality, autoLayout, wireValues,
      });
      onToast(`Лист сохранён: ${name}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось создать файл');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTemplate = (t: PrintTemplate) => {
    const next = upsertTemplate(custom, t);
    setCustom(next);
    setTemplateId(t.id);
    onToast(`Шаблон «${t.name}» сохранён`);
  };

  const handleDelete = () => {
    if (template.builtIn) return;
    if (!window.confirm(`Удалить шаблон «${template.name}»?`)) return;
    setCustom(deleteTemplate(custom, template.id));
    setTemplateId(templates[0].id);
  };

  const handleImport = async (file: File) => {
    try {
      const imported = parseTemplateFile(await file.text());
      // чужой id не должен затереть существующий (включая встроенный) шаблон
      const safe = templates.some((t) => t.id === imported.id)
        ? cloneTemplate(imported, imported.name)
        : imported;
      handleSaveTemplate(safe);
    } catch (e) {
      setError(e instanceof Error ? `Импорт шаблона: ${e.message}` : 'Не удалось прочитать файл шаблона');
    }
  };

  return (
    <>
      <div className="modal-backdrop" onClick={onClose} onKeyDown={(e) => e.stopPropagation()}>
        <div className="modal-window modal-xl" onClick={(e) => e.stopPropagation()}>
          <div className="modal-header">
            <div className="modal-title-row">
              <Printer size={18} className="accent-icon" />
              <h2>Экспорт листа по шаблону</h2>
            </div>
            <button type="button" className="modal-close-btn" onClick={onClose}>
              <X size={18} />
            </button>
          </div>

          <div className="modal-body tpl-export-body">
            {/* ------------ левая колонка: настройки ------------ */}
            <div className="tpl-export-settings">
              <h4>Шаблон</h4>
              <select
                className="tpl-select-wide"
                value={template.id}
                onChange={(e) => setTemplateId(e.target.value)}
              >
                <optgroup label="Встроенные">
                  {templates.filter((t) => t.builtIn).map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </optgroup>
                {custom.length > 0 && (
                  <optgroup label="Мои шаблоны">
                    {custom.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </optgroup>
                )}
              </select>
              {template.description && <p className="tpl-muted">{template.description}</p>}

              <div className="tpl-actions-row">
                <button type="button" className="btn-secondary" onClick={() => setEditing(createBlankTemplate())}>
                  <FilePlus2 size={14} /> Новый
                </button>
                {template.builtIn ? (
                  <button type="button" className="btn-secondary" onClick={() => setEditing(cloneTemplate(template))}
                    title="Встроенный шаблон не меняется — создастся копия, которую можно править">
                    <Copy size={14} /> Копировать и править
                  </button>
                ) : (
                  <button type="button" className="btn-secondary" onClick={() => setEditing(template)}>
                    <Pencil size={14} /> Править
                  </button>
                )}
                {!template.builtIn && (
                  <button type="button" className="btn-danger" onClick={handleDelete}>
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              <div className="tpl-actions-row">
                <button type="button" className="btn-secondary" onClick={() => exportTemplateFile(template)}
                  title="Сохранить шаблон в файл .logictemplate.json">
                  <Download size={14} /> В файл
                </button>
                <button type="button" className="btn-secondary" onClick={() => importRef.current?.click()}>
                  <Upload size={14} /> Из файла
                </button>
                <input
                  ref={importRef}
                  type="file"
                  accept=".json,application/json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImport(f);
                    e.target.value = '';
                  }}
                />
              </div>

              <h4>Поля листа</h4>
              {usedKeys.length === 0 ? (
                <p className="tpl-muted">В этом шаблоне нет полей — заполнять нечего.</p>
              ) : (
                <div className="tpl-fields-grid">
                  {FIELD_DEFS.filter((f) => usedKeys.includes(f.key)).map((f) => (
                    <label key={f.key} className="tpl-field">
                      <span>{f.label}</span>
                      <input
                        type="text"
                        value={fields[f.key] ?? ''}
                        onChange={(e) => setFields((prev) => ({ ...prev, [f.key]: e.target.value }))}
                      />
                    </label>
                  ))}
                </div>
              )}

              <h4>Расположение элементов</h4>
              <div className="tpl-format-grid tpl-layout-grid">
                <button type="button" className={`tpl-format-btn ${!autoLayout ? 'active' : ''}`}
                  onClick={() => setAutoLayout(false)}>Как на холсте</button>
                <button type="button" className={`tpl-format-btn ${autoLayout ? 'active' : ''}`}
                  onClick={() => setAutoLayout(true)}>Автокомпоновка</button>
              </div>
              <p className="tpl-muted">
                {autoLayout
                  ? 'Элементы раскладываются заново по колонкам «входы | элементы | индикаторы».'
                  : 'Координаты элементов сохраняются: схема на листе выглядит так же, как в рабочей области.'}
              </p>

              <h4>Формат файла</h4>
              <div className="tpl-format-grid">
                {SHEET_FORMATS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={`tpl-format-btn ${format === f.id ? 'active' : ''}`}
                    onClick={() => setFormat(f.id)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <p className="tpl-muted">{info.hint}</p>

              {info.raster && (
                <label className="tpl-field">
                  <span>Разрешение</span>
                  <select value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>
                    {DPI_OPTIONS.map((d) => <option key={d} value={d}>{d} DPI</option>)}
                  </select>
                  {px && <small className="tpl-muted">{px.w} × {px.h} px</small>}
                </label>
              )}
              {info.lossy && (
                <label className="tpl-field">
                  <span>Качество: {Math.round(quality * 100)}%</span>
                  <input type="range" min={0.3} max={1} step={0.01} value={quality}
                    onChange={(e) => setQuality(Number(e.target.value))} />
                </label>
              )}
              {format === 'vsdx' && (
                <p className="tpl-note">
                  Старый бинарный .vsd в браузере создать нельзя. Файл .vsdx открывается в Visio 2013+,
                  а оттуда можно пересохранить как .vsd.
                </p>
              )}

              {error && <div className="tpl-error">{error}</div>}

              <button type="button" className="btn-primary full-w" disabled={busy || !preview} onClick={handleExport}>
                <Download size={15} /> {busy ? 'Создаю файл…' : `Скачать ${info.label}`}
              </button>
            </div>

            {/* ------------ правая колонка: предпросмотр ------------ */}
            <div className="tpl-export-preview">
              <div className="tpl-preview-title">
                <LayoutTemplate size={14} /> Предпросмотр · {template.format}{' '}
                {template.orientation === 'landscape' ? 'альбомный' : 'книжный'}
              </div>
              <div className="tpl-preview-sheet">
                {preview ? (
                  <img src={preview.url} alt="Предпросмотр листа" />
                ) : (
                  <p className="tpl-muted">Не удалось построить предпросмотр.</p>
                )}
              </div>
              {graph.nodes.length === 0 && (
                <p className="tpl-warn">На холсте нет элементов — лист будет с пустой схемой.</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {editing && (
        <TemplateEditorModal
          initial={editing}
          onSave={handleSaveTemplate}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
};
