/*
 * ============================================================================
 *  ГЕНЕРАТОР WORD-ОТЧЁТА (.docx) — docxReport.ts
 * ============================================================================
 *  Требование научрука: «экспорт для печати или для отчёта, чтобы лабораторную
 *  сделать полегче». Эта функция собирает ГОТОВЫЙ документ Word из текущей
 *  схемы: титульный лист, чертёж схемы (вставка картинкой PNG), перечень
 *  элементов, теоретические сведения, таблица истинности, формулы
 *  (СДНФ/СКНФ/минимизация). Оформление — как в курсовых и лабораторных:
 *  Times New Roman 14 пт, полуторный интервал, абзацный отступ,
 *  таблицы в тонкую сетку.
 *
 *  КАК ЭТО РАБОТАЕТ (легко объяснить на защите):
 *  .docx — это ZIP-архив с XML-файлами по стандарту Office Open XML:
 *    [Content_Types].xml — список типов частей;
 *    _rels/.rels          — связи корня (где главный документ);
 *    word/document.xml    — сам текст документа;
 *    word/styles.xml      — шрифт и интервал по умолчанию для всего документа;
 *    word/media/scheme.png— наш чертёж;
 *    word/_rels/document.xml.rels — связи документа (стили, картинка).
 *  Мы собираем эти части сами (без библиотек) и упаковываем своим
 *  мини-ZIP (zip.ts). Формат по-настоящему открывается в Word/LibreOffice.
 * ============================================================================
 */
import { CircuitAnalysis } from '../engine/analyzer';
import { buildZip } from './zip';

/** Экранирование текста для XML. */
function x(s: string): string {
  return s
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* --- Оформление по стандарту курсовых/лабораторных работ --- */
/** Ширина текста на странице (A4 − поля 25 мм слева и 10 мм справа, как в шаблоне с рамкой), твипы. */
const TEXT_WIDTH_TWIPS = 9922;
/** Абзацный отступ первой строки — 1,25 см. */
const FIRST_LINE_INDENT = 709;
/** Кегль в таблицах — 12 пт (в таблицах допускается мельче основного текста). */
const TABLE_FONT_HALF_POINTS = 24;


/* --- Рамка и основная надпись (ГОСТ 2.104), как в «Шаблон_отчёта.docx» --- */
const MM_TW = 56.6929;
const mmTw = (v: number) => Math.round(v * MM_TW);
const STAMP_LEFT = [10, 10, 25, 15, 10]; // мм, итого 70

interface StampCell {
  w: number; text?: string; span?: number; vm?: 'restart' | 'cont';
  size?: number; italic?: boolean; left?: boolean; page?: boolean;
}

function stampCell(c: StampCell): string {
  const size = c.size ?? 20;
  const rPr = `<w:rPr>${c.italic ? '<w:i/>' : ''}<w:sz w:val="${size}"/><w:szCs w:val="${size}"/></w:rPr>`;
  const edge = (e: string) => `<w:${e} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`;
  let inner = '';
  if (c.page) inner = `<w:fldSimple w:instr=" PAGE "><w:r>${rPr}<w:t>1</w:t></w:r></w:fldSimple>`;
  else if (c.text) inner = `<w:r>${rPr}<w:t xml:space="preserve">${x(c.text)}</w:t></w:r>`;
  return (
    `<w:tc><w:tcPr><w:tcW w:w="${mmTw(c.w)}" w:type="dxa"/>` +
    (c.span ? `<w:gridSpan w:val="${c.span}"/>` : '') +
    (c.vm ? `<w:vMerge${c.vm === 'restart' ? ' w:val="restart"' : ''}/>` : '') +
    `<w:tcBorders>${['top', 'left', 'bottom', 'right'].map(edge).join('')}</w:tcBorders>` +
    `<w:vAlign w:val="center"/></w:tcPr>` +
    `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/>` +
    `<w:jc w:val="${c.left ? 'left' : 'center'}"/></w:pPr>${inner}</w:p></w:tc>`
  );
}

const stampRow = (cells: StampCell[]) =>
  `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${mmTw(5)}" w:hRule="exact"/></w:trPr>` +
  cells.map(stampCell).join('') + `</w:tr>`;

function stampTable(grid: number[], rows: StampCell[][]): string {
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${mmTw(185)}" w:type="dxa"/><w:tblInd w:w="${-mmTw(5)}" w:type="dxa"/>` +
    `<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="40" w:type="dxa"/><w:right w:w="40" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
    `<w:tblGrid>${grid.map((g) => `<w:gridCol w:w="${mmTw(g)}"/>`).join('')}</w:tblGrid>` +
    rows.map(stampRow).join('') + `</w:tbl>`
  );
}

const FTR_OPEN =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">`;
const TINY_PARA = `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>`;

/** Форма 2 (первый лист): 185×40 мм. Название работы подставляется в графу названия. */
function stampFirstXml(title: string): string {
  const [a, b, c, d, e] = STAMP_LEFT;
  const blank = (): StampCell[] => STAMP_LEFT.map((w) => ({ w }));
  const lab = (t: string, w: number): StampCell => ({ w, text: t, size: 18, italic: true });
  const role = (t: string): StampCell => ({ w: a + b, span: 2, text: t, size: 20, left: true });
  const tail = (): StampCell[] => [{ w: c }, { w: d }, { w: e }];
  const grid = [...STAMP_LEFT, 70, 15, 15, 15];
  return FTR_OPEN + stampTable(grid, [
    [...blank(), { w: 115, span: 4, vm: 'restart' }],
    [...blank(), { w: 115, span: 4, vm: 'cont' }],
    [lab('Изм.', a), lab('Лист', b), lab('№ докум.', c), lab('Подп.', d), lab('Дата', e), { w: 115, span: 4, vm: 'cont' }],
    [role('Разраб.'), ...tail(), { w: 70, vm: 'restart', text: title, size: 28 }, lab('Лит.', 15), lab('Лист', 15), lab('Листов', 15)],
    [role('Провер.'), ...tail(), { w: 70, vm: 'cont' }, { w: 15 }, { w: 15 }, { w: 15 }],
    [role(''), ...tail(), { w: 70, vm: 'cont' }, { w: 45, span: 3, vm: 'restart' }],
    [role('Н. контр.'), ...tail(), { w: 70, vm: 'cont' }, { w: 45, span: 3, vm: 'cont' }],
    [role('Утв.'), ...tail(), { w: 70, vm: 'cont' }, { w: 45, span: 3, vm: 'cont' }],
  ]) + TINY_PARA + `</w:ftr>`;
}

/** Форма 2а (последующие листы): 185×15 мм с номером страницы. */
function stampNextXml(): string {
  const [a, b, c, d, e] = STAMP_LEFT;
  const blank = (): StampCell[] => STAMP_LEFT.map((w) => ({ w }));
  const lab = (t: string, w: number): StampCell => ({ w, text: t, size: 18, italic: true });
  return FTR_OPEN + stampTable([...STAMP_LEFT, 105, 10], [
    [...blank(), { w: 105, vm: 'restart' }, lab('Лист', 10)],
    [...blank(), { w: 105, vm: 'cont' }, { w: 10, vm: 'restart', page: true, size: 28 }],
    [lab('Изм.', a), lab('Лист', b), lab('№ докум.', c), lab('Подп.', d), lab('Дата', e), { w: 105, vm: 'cont' }, { w: 10, vm: 'cont' }],
  ]) + TINY_PARA + `</w:ftr>`;
}

const HDR_XML =
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
  `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p></w:hdr>`;

/** Свойства раздела с рамкой: поле для подшивки 20 мм слева, 5 мм с остальных сторон. */
const FRAME_SECTION =
  `<w:headerReference w:type="default" r:id="rId6"/><w:headerReference w:type="first" r:id="rId6"/>` +
  `<w:footerReference w:type="default" r:id="rId4"/><w:footerReference w:type="first" r:id="rId3"/>` +
  `<w:pgSz w:w="11906" w:h="16838"/>` +
  `<w:pgMar w:top="${mmTw(15)}" w:right="${mmTw(10)}" w:bottom="${mmTw(25)}" w:left="${mmTw(25)}" w:header="${mmTw(10)}" w:footer="${mmTw(5)}" w:gutter="0"/>` +
  `<w:pgBorders w:offsetFrom="text">` +
  ['top', 'left', 'bottom', 'right']
    .map((e) => `<w:${e} w:val="single" w:sz="18" w:space="${e === 'bottom' ? 0 : 14}" w:color="000000"/>`).join('') +
  `</w:pgBorders><w:pgNumType w:start="2"/><w:titlePg/>`;

/** Абзац Word. */
function p(
  text: string,
  opts: {
    bold?: boolean;
    center?: boolean;
    /** Кегль в полупунктах (28 = 14 пт). */
    size?: number;
    /** Абзацный отступ + выравнивание по ширине (основной текст). */
    indent?: boolean;
    /** Не отрывать абзац от следующего (заголовки, подписи). */
    keepNext?: boolean;
  } = {}
): string {
  const { bold, center, size, indent, keepNext } = opts;
  const sizeXml = size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : '';
  const runProps = `<w:rPr>${bold ? '<w:b/>' : ''}${sizeXml}</w:rPr>`;
  const paraProps =
    (center ? '<w:jc w:val="center"/>' : '') +
    (indent ? `<w:ind w:firstLine="${FIRST_LINE_INDENT}"/><w:jc w:val="both"/>` : '') +
    (keepNext ? '<w:keepNext/>' : '');
  return (
    `<w:p><w:pPr>${paraProps}</w:pPr>` +
    `<w:r>${runProps}<w:t xml:space="preserve">${x(text)}</w:t></w:r></w:p>`
  );
}

/** Пустой абзац-отступ. */
const gap = () => '<w:p/>';

/** Разрыв страницы. */
const pageBreak = () => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

/** Заголовок раздела: полужирный, по центру, не в конце страницы.
 *  outlineLvl — уровень заголовка: по нему Word строит оглавление. */
function heading(text: string, level: number): string {
  return (
    `<w:p><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:jc w:val="center"/>` +
    `<w:outlineLvl w:val="${level - 1}"/></w:pPr>` +
    `<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${x(text)}</w:t></w:r></w:p>`
  );
}

/** Ячейка таблицы. */
function tableCell(text: string, widthTwips: number, opts: { header?: boolean; alignLeft?: boolean } = {}): string {
  const bold = opts.header ? '<w:b/>' : '';
  return (
    `<w:tc><w:tcPr><w:tcW w:w="${widthTwips}" w:type="dxa"/>` +
    (opts.header ? '<w:shd w:val="clear" w:fill="E8EAF6"/>' : '') + `<w:vAlign w:val="center"/>` +
    `</w:tcPr>` +
    `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>` +
    `<w:jc w:val="${opts.alignLeft && !opts.header ? 'left' : 'center'}"/></w:pPr>` +
    `<w:r><w:rPr>${bold}<w:sz w:val="${TABLE_FONT_HALF_POINTS}"/><w:szCs w:val="${TABLE_FONT_HALF_POINTS}"/></w:rPr>` +
    `<w:t xml:space="preserve">${x(text)}</w:t></w:r></w:p></w:tc>`
  );
}

/** Таблица Word: тонкая чёрная сетка одинаковой толщины, ровно по ширине
 *  текста, строки не разрываются между страницами, шапка повторяется. */
function wordTable(
  head: string[],
  rows: string[][],
  /** Ширины столбцов в твипах; без них — поровну. */
  widths?: number[],
  /** Номер столбца, который выравнивать влево (остальные — по центру). */
  leftColumn: number = -1
): string {
  const columnWidths = widths ?? head.map(() => Math.floor(TEXT_WIDTH_TWIPS / head.length));
  const totalWidth = columnWidths.reduce((sum, w) => sum + w, 0);
  const border = (edge: string) => `<w:${edge} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`;
  const bodyRow = (cells: string[]) =>
    `<w:tr><w:trPr><w:cantSplit/></w:trPr>` +
    cells.map((v, i) => tableCell(v, columnWidths[i], { alignLeft: i === leftColumn })).join('') +
    `</w:tr>`;
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${totalWidth}" w:type="dxa"/><w:jc w:val="center"/>` +
    `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders>` +
    `<w:tblLayout w:type="fixed"/>` +
    `<w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar>` +
    `</w:tblPr><w:tblGrid>${columnWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>` +
    `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>` +
    head.map((h, i) => tableCell(h, columnWidths[i], { header: true })).join('') +
    `</w:tr>` +
    rows.map(bodyRow).join('') +
    `</w:tbl>`
  );
}

/** Поровну разделить остаток ширины между столбцами. */
function evenWidths(head: string[], firstWidth: number): number[] {
  const restWidth = Math.floor((TEXT_WIDTH_TWIPS - firstWidth) / Math.max(head.length - 1, 1));
  return [firstWidth, ...head.slice(1).map(() => restWidth)];
}

/** Таблица истинности как таблица Word: узкий столбец «№». */
function truthTable(analysis: CircuitAnalysis): string {
  const head = ['№', ...analysis.inputs.map((i) => i.label), ...analysis.outputs.map((o) => o.label)];
  const rows = analysis.rows.map((row) => [
    String(row.index),
    ...row.inputs.map((v) => (v ? '1' : '0')),
    ...row.outputs.map((v) => (v ? '1' : '0')),
  ]);
  return wordTable(head, rows, evenWidths(head, 800));
}

/** Таблица из справки элемента (таблица истинности / переходов). */
function helpTable(columns: string[], rows: string[][]): string {
  return wordTable(columns, rows, evenWidths(columns, 1600), 0);
}

/** Вставка картинки: relationship id + размеры в EMU.
 *  1 см = 360000 EMU; чертёж растягиваем на 16 см ширины, высота —
 *  по пропорции исходного SVG (чертёж не искажается). */
function image(relId: string, pxW: number, pxH: number): string {
  const maxWidthEmu = 16 * 360000; // 16 см
  const maxHeightEmu = 22 * 360000; // помещается на лист A4 с полями и подписью
  let widthEmu = maxWidthEmu;
  let heightEmu = Math.round((Math.max(pxH, 1) / Math.max(pxW, 1)) * widthEmu);
  if (heightEmu > maxHeightEmu) {
    const k = maxHeightEmu / heightEmu;
    heightEmu = maxHeightEmu;
    widthEmu = Math.max(1, Math.round(widthEmu * k));
  }
  return (
    `<w:p><w:pPr><w:keepNext/><w:jc w:val="center"/></w:pPr>` +
    `<w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${widthEmu}" cy="${heightEmu}"/>` +
    `<wp:docPr id="1" name="Схема"/>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr><pic:cNvPr id="1" name="Схема"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${widthEmu}" cy="${heightEmu}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic>` +
    `</wp:inline></w:drawing></w:r></w:p>`
  );
}

/** Сведения об одном элементе для раздела «Теоретические сведения». */
export interface TheorySection {
  /** Название элемента (заголовок подраздела). */
  name: string;
  /** Абзацы: принцип работы, реализуемые функции, устройство на вентилях. */
  paragraphs: string[];
  /** Таблица истинности / переходов из справки элемента. */
  table?: { columns: string[]; rows: string[][] };
}

export interface DocxReportParams {
  projectName: string;
  /** SVG-строка чертежа (из buildSchemeSvg). */
  schemeSvg: string;
  /** Размеры чертежа в пикселях (для пропорций картинки). */
  schemeWidthPx: number;
  schemeHeightPx: number;
  /** PNG-байты чертежа (base64) — вставляются в документ. */
  schemePngBase64: string;
  /** Результат анализа (таблица истинности + формулы). */
  analysis: CircuitAnalysis | null;
  /** Список элементов схемы для перечня. */
  componentList: { type: string; label: string; count: number }[];
  /** Теория по сложным элементам схемы (по одному разделу на тип элемента). */
  theorySections?: TheorySection[];
}

/** Собрать .docx (Uint8Array) — готовый файл для Word. */
export function buildDocxReport(params: DocxReportParams): Uint8Array {
  const {
    projectName,
    schemeWidthPx, schemeHeightPx,
    schemePngBase64, analysis, componentList, theorySections = [],
  } = params;

  const doc: string[] = [];

  // ---- Титульный лист (по образцу шаблона отчёта: «Шаблон_отчёта.docx») ----
  // Фамилии, группа и подписи не подставляются — их вписывают от руки или в Word.
  const sizeSmall = 24; // 12 пт для шапки
  doc.push(p('Министерство образования Республики Беларусь', { center: true, size: sizeSmall }));
  doc.push(p('Министерство науки и высшего образования Российской Федерации', { center: true, size: sizeSmall }));
  doc.push(gap());
  doc.push(p('Межгосударственное образовательное учреждение высшего образования', { center: true, size: sizeSmall }));
  doc.push(p('«Белорусско-Российский университет»', { center: true, size: sizeSmall }));
  doc.push(gap());
  doc.push(p('Кафедра «______________________________»', { center: true, size: sizeSmall }));
  doc.push(gap(), gap(), gap());
  doc.push(p('ОТЧЁТ', { bold: true, center: true, size: 32 }));
  doc.push(gap());
  doc.push(p('по дисциплине «ЭВМ, периферийные устройства и контроллеры»', { center: true }));
  doc.push(gap());
  doc.push(p(`на тему «${projectName}»`, { center: true }));
  doc.push(gap(), gap(), gap());
  const signLine = (label: string) => p(`${label} ____________  ____________  ____________`, { size: sizeSmall });
  doc.push(signLine('Выполнил студент гр. ______'));
  doc.push(p('подпись                    Ф.И.О.', { size: 18, center: true }));
  doc.push(signLine('Руководитель'));
  doc.push(p('подпись                    Ф.И.О.', { size: 18, center: true }));
  doc.push(gap(), gap());
  doc.push(p(`Могилёв ${new Date().getFullYear()}`, { center: true }));
  // Конец титульного раздела (без рамки), дальше — раздел с рамкой и штампом
  doc.push(
    `<w:p><w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="${mmTw(20)}" w:right="${mmTw(15)}" w:bottom="${mmTw(15)}" w:left="${mmTw(25)}" w:header="708" w:footer="708" w:gutter="0"/>` +
    `</w:sectPr></w:pPr></w:p>`
  );

  // ---- Содержание (поле TOC; Word заполнит при открытии) ----
  doc.push(p('Содержание', { bold: true, center: true, size: 32 }));
  doc.push(
    `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r>` +
    `<w:r><w:instrText xml:space="preserve"> TOC \\o "1-2" \\h \\z \\u </w:instrText></w:r>` +
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r>` +
    `<w:r><w:t>Нажмите F9, чтобы обновить содержание</w:t></w:r>` +
    `<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`
  );
  doc.push(pageBreak());

  // ---- 1. Принципиальная схема ----
  doc.push(heading('1 Принципиальная схема', 1));
  doc.push(p('Схема собрана в веб-сервисе LogicFlow Studio (аналог Logic.ly / NI Multisim). '
    + 'Элементы соединены проводниками; логический уровень подсвечен толщиной линии.', { indent: true }));

  // Картинка схемы (relationship rId2 -> media/scheme.png)
  doc.push(image('rId2', schemeWidthPx, schemeHeightPx));
  doc.push(p('Рисунок 1 — Принципиальная схема устройства', { center: true }));
  doc.push(gap());

  // ---- 2. Перечень элементов ----
  doc.push(heading('2 Перечень элементов', 1));
  doc.push(wordTable(
    ['№', 'Элемент', 'Кол-во, шт.'],
    componentList.map((c, i) => [String(i + 1), c.type, String(c.count)]),
    [800, TEXT_WIDTH_TWIPS - 800 - 2000, 2000],
    1
  ));
  doc.push(gap());

  // ---- 3. Теоретические сведения (каждый элемент — один раз) ----
  if (theorySections.length > 0) {
    doc.push(heading('3 Теоретические сведения', 1));
    theorySections.forEach((section, i) => {
      doc.push(heading(`3.${i + 1} ${section.name}`, 2));
      for (const paragraph of section.paragraphs) doc.push(p(paragraph, { indent: true }));
      if (section.table) doc.push(helpTable(section.table.columns, section.table.rows));
    });
    doc.push(gap());
  }

  // ---- Таблица истинности и формулы (номера сдвигаются, если есть теория) ----
  const truthNumber = theorySections.length > 0 ? 4 : 3;
  if (analysis && analysis.canBuildTable) {
    doc.push(heading(`${truthNumber} Таблица истинности`, 1));
    doc.push(truthTable(analysis));
    doc.push(gap());

    doc.push(heading(`${truthNumber + 1} Аналитические формы выходных функций`, 1));
    for (const f of analysis.formulas) {
      doc.push(p(`Выход ${f.outputLabel}:`, { bold: true, keepNext: true }));
      doc.push(p(`СДНФ: ${f.sdnf.eng}`, { indent: true }));
      doc.push(p(`СКНФ: ${f.sknf.eng}`, { indent: true }));
      doc.push(p(`Минимизированная ДНФ (Квайн — Мак-Класки): ${f.minimizedDnf.eng}`, { indent: true }));
      doc.push(gap());
    }
    if (analysis.hasSequentialElements) {
      doc.push(p('Примечание: схема содержит последовательностные элементы; '
        + 'таблица истинности построена для комбинационной части при нулевом '
        + 'начальном состоянии.', { indent: true }));
    }
  } else if (analysis) {
    doc.push(heading(`${truthNumber} Таблица истинности`, 1));
    doc.push(p(analysis.reason || 'Таблица истинности для этой схемы не может быть построена.', { indent: true }));
  }

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    `<w:body>${doc.join('')}` +
    `<w:sectPr>${FRAME_SECTION}</w:sectPr>` +
    `</w:body></w:document>`;

  // ---- Стили: Times New Roman 14 пт и полуторный интервал для всего документа ----
  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults><w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Times New Roman" w:cs="Times New Roman"/>` +
    `<w:sz w:val="28"/><w:szCs w:val="28"/>` +
    `<w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/>` +
    `</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>` +
    `<w:spacing w:after="0" w:line="360" w:lineRule="auto"/>` +
    `</w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    `</w:styles>`;

  // ---- Служебные части пакета ----
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Default Extension="png" ContentType="image/png"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>` +
    `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
    `<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
    `<Override PartName="/word/footer2.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>` +
    `</Types>`;

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdDoc" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const docRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/scheme.png"/>` +
    `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>` +
    `<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer2.xml"/>` +
    `<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>` +
    `<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>` +
    `</Relationships>`;

  return buildZip([
    { name: '[Content_Types].xml', content: contentTypes },
    { name: '_rels/.rels', content: rootRels },
    { name: 'word/document.xml', content: documentXml },
    { name: 'word/styles.xml', content: stylesXml },
    { name: 'word/settings.xml', content:
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:updateFields w:val="true"/></w:settings>` },
    { name: 'word/header1.xml', content: HDR_XML },
    { name: 'word/footer1.xml', content: stampFirstXml(projectName) },
    { name: 'word/footer2.xml', content: stampNextXml() },
    { name: 'word/_rels/document.xml.rels', content: docRels },
    { name: 'word/media/scheme.png', content: base64ToBytes(schemePngBase64) },
  ]);
}

/** base64 -> байты PNG (для ZIP-части word/media/scheme.png). */
function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
