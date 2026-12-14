/*
 * ============================================================================
 *  СБОРКА ЛИСТА: ШАБЛОН + ЧЕРТЁЖ СХЕМЫ (composeSheet.ts)
 * ============================================================================
 *  buildSheetSvg берёт шаблон, значения полей и SVG чертежа схемы и
 *  собирает один SVG размером в настоящий лист (297×420 мм и т.п.).
 *  Из этого SVG делаются все форматы: svg, png/jpeg/webp (через canvas)
 *  и vsdx (рамка — нативные фигуры, схема — картинка).
 * ============================================================================
 */
import { paperSizeMm } from './paper';
import { num, templateToSvgFragment } from './renderTemplate';
import { ExportFields, PrintTemplate } from './types';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Предел увеличения: мм на 1 px чертежа (0.5 ≈ ×1.9 от натурального вида). */
const MAX_MM_PER_PX = 0.5;
/** Поля, если в шаблоне нет области схемы. */
const FALLBACK_MARGIN_MM = 10;

/** Область схемы из шаблона; если её нет — весь лист с полями. */
export function getSchemeArea(template: PrintTemplate): Rect {
  const el = template.elements.find((e) => e.kind === 'scheme');
  if (el && el.kind === 'scheme') return { x: el.x, y: el.y, w: el.w, h: el.h };
  const { w, h } = paperSizeMm(template.format, template.orientation);
  return {
    x: FALLBACK_MARGIN_MM,
    y: FALLBACK_MARGIN_MM,
    w: w - FALLBACK_MARGIN_MM * 2,
    h: h - FALLBACK_MARGIN_MM * 2,
  };
}

/** Размер SVG-чертежа в пикселях (из атрибутов width/height). */
export function parseSvgSize(svg: string): { w: number; h: number } {
  const w = svg.match(/<svg[^>]*?\swidth="([\d.]+)/);
  const h = svg.match(/<svg[^>]*?\sheight="([\d.]+)/);
  return { w: w ? Number(w[1]) : 800, h: h ? Number(h[1]) : 600 };
}

/** Вписать чертёж в область: по центру, с сохранением пропорций. */
export function fitScheme(area: Rect, schemeW: number, schemeH: number): Rect {
  const sw = Math.max(schemeW, 1);
  const sh = Math.max(schemeH, 1);
  const k = Math.min(area.w / sw, area.h / sh, MAX_MM_PER_PX);
  const w = sw * k;
  const h = sh * k;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h };
}

export interface SheetBuild {
  svg: string;
  widthMm: number;
  heightMm: number;
  /** Где на листе стоит чертёж (мм). */
  schemeRect: Rect;
}

/** Содержимое <svg>...</svg> без внешнего тега. */
function innerSvg(svg: string): string {
  const svgStart = svg.indexOf('<svg');
  if (svgStart < 0) return '';
  const open = svg.indexOf('>', svgStart);
  const close = svg.lastIndexOf('</svg>');
  return open >= 0 && close > open ? svg.slice(open + 1, close) : '';
}

export function buildSheetSvg(params: {
  template: PrintTemplate;
  schemeSvg: string;
  fields: ExportFields;
}): SheetBuild {
  const { template, schemeSvg, fields } = params;
  const { w: widthMm, h: heightMm } = paperSizeMm(template.format, template.orientation);
  const size = parseSvgSize(schemeSvg);
  const schemeRect = fitScheme(getSchemeArea(template), size.w, size.h);

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" ` +
    `viewBox="0 0 ${widthMm} ${heightMm}">\n` +
    `<rect x="0" y="0" width="${widthMm}" height="${heightMm}" fill="#ffffff"/>\n` +
    templateToSvgFragment(template, fields) +
    `\n<svg x="${num(schemeRect.x)}" y="${num(schemeRect.y)}" width="${num(schemeRect.w)}" ` +
    `height="${num(schemeRect.h)}" viewBox="0 0 ${size.w} ${size.h}" ` +
    `preserveAspectRatio="xMidYMid meet">${innerSvg(schemeSvg)}</svg>\n` +
    `</svg>`;

  return { svg, widthMm, heightMm, schemeRect };
}
