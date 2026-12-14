/*
 * ============================================================================
 *  ЭКСПОРТ ДЛЯ ОТЧЁТА — ФАСАД (exportReport.ts)
 * ============================================================================
 *  Единая точка входа, которой пользуется App:
 *    exportSchemeSvg(...)  — скачать чертёж как .svg (векторный);
 *    exportSchemePng(...)  — скачать чертёж как .png (для Word);
 *    exportWordReport(...) — собрать и скачать готовый .docx:
 *        титульный лист -> чертёж -> перечень элементов ->
 *        теоретические сведения -> таблица истинности ->
 *        формулы (СДНФ/СКНФ/минимизация).
 *
 *  Требование научрука: «экспорт для печати или для отчёта по схеме,
 *  чтобы можно было сохранить картинки, ворд — чтобы лабораторную
 *  работу можно было сделать полегче».
 * ============================================================================
 */
import { CircuitGraph, ICDefinition } from '../types/circuit';
import { analyzeCircuit } from '../engine/analyzer';
import { buildSchemeSvg, SchemeSvgOptions } from './schemeSvg';
import { svgToPngBlob } from './rasterize';
import { buildDocxReport, TheorySection } from './docxReport';
import { getDefinition, getInternalScheme, LIBRARY } from '../library';
import { downloadBlob, safeName } from './download';

/** Список элементов схемы для раздела «Перечень элементов» отчёта.
 *  Группируем по типу, счётчик — сколько штук; метки не вмешиваем
 *  в название (иначе выходило «Полусумматор (Полусумматор)»). */
export function buildComponentList(
  graph: CircuitGraph
): { type: string; label: string; count: number }[] {
  const byType = new Map<string, number>();
  for (const node of graph.nodes) {
    const def = getDefinition(node.type);
    const key = def ? def.name : node.type;
    byType.set(key, (byType.get(key) ?? 0) + 1);
  }
  return Array.from(byType.entries()).map(([name, count]) => ({
    type: name,
    label: '',
    count,
  }));
}

/** Собрать теорию по сложным элементам схемы для раздела отчёта
 *  «Теоретические сведения». «Сложный» = элемент с внутренней схемой
 *  из базовых вентилей (src/library/internalSchemes.ts): сумматоры,
 *  шифратор, дешифратор, триггеры. Текст берётся из справки элемента
 *  (поле help) — тот же текст показывается в окне «Справочник».
 *  Одинаковые элементы (4 сумматора) дают одну запись без дублей;
 *  порядок — как в палитре. */
export function buildTheorySections(graph: CircuitGraph): TheorySection[] {
  const usedTypes = new Set(graph.nodes.map((node) => node.type));
  return LIBRARY.filter((def) => usedTypes.has(def.type) && getInternalScheme(def.type))
    .map((def) => {
      const scheme = getInternalScheme(def.type)!;
      const paragraphs = [
        def.help?.principle ?? def.description,
        `Реализуемые функции: ${scheme.formula}.`,
        `Устройство на базовых вентилях: ${scheme.principle}`,
      ];
      return {
        name: def.name,
        paragraphs,
        table: def.help?.table,
      };
    });
}

/** Скачать SVG-чертёж (векторный — идеален для печати). */
export function exportSchemeSvg(
  graph: CircuitGraph,
  icMap: Record<string, ICDefinition>,
  projectName: string,
  options: SchemeSvgOptions = {}
): void {
  const svg = buildSchemeSvg(graph, icMap, options);
  downloadBlob(
    new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }),
    `${safeName(projectName)}.svg`
  );
}

/** Скачать PNG-чертёж (2x — резкий при вставке в Word и печати). */
export async function exportSchemePng(
  graph: CircuitGraph,
  icMap: Record<string, ICDefinition>,
  projectName: string,
  options: SchemeSvgOptions = {}
): Promise<void> {
  const svg = buildSchemeSvg(graph, icMap, options);
  const png = await svgToPngBlob(svg, 2);
  downloadBlob(png, `${safeName(projectName)}.png`);
}

/** Собрать и скачать Word-отчёт (.docx) по текущей схеме. */
export async function exportWordReport(
  graph: CircuitGraph,
  icMap: Record<string, ICDefinition>,
  projectName: string,
  options: SchemeSvgOptions = {}
): Promise<void> {
  // 1) Чертёж схемы (SVG -> PNG 2x для вставки в документ)
  const svg = buildSchemeSvg(graph, icMap, options);
  const pngBlob = await svgToPngBlob(svg, 2);
  const pngBase64 = await blobToBase64(pngBlob);

  // Размеры чертежа — из атрибутов корневого <svg> (для пропорций картинки)
  const wMatch = svg.match(/<svg[^>]*?\swidth="([\d.]+)"/);
  const hMatch = svg.match(/<svg[^>]*?\sheight="([\d.]+)"/);
  const widthPx = wMatch ? Number(wMatch[1]) : 800;
  const heightPx = hMatch ? Number(hMatch[1]) : 600;

  // 2) Анализ схемы (таблица истинности + формулы)
  const analysis = analyzeCircuit(graph, icMap);

  // 3) Сборка .docx и скачивание
  const docxBytes = buildDocxReport({
    projectName,
    schemeSvg: svg,
    schemeWidthPx: widthPx,
    schemeHeightPx: heightPx,
    schemePngBase64: pngBase64,
    analysis,
    componentList: buildComponentList(graph),
    theorySections: buildTheorySections(graph),
  });
  downloadBlob(
    new Blob([docxBytes as unknown as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    }),
    `${safeName(projectName)}_отчёт.docx`
  );
}

/** Blob -> base64 (для переноса PNG внутрь ZIP-архива docx). */
function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('Не удалось прочитать PNG'));
    reader.readAsDataURL(blob);
  });
}
