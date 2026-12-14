/*
 * ============================================================================
 *  МИНИ-АРХИВАТОР ZIP (zip.ts)
 * ============================================================================
 *  Для экспорта Word-отчёта нужно упаковать несколько файлов в один
 *  архив (.docx — это и есть ZIP с XML внутри). Готовые zip-библиотеки
 *  весят десятки килобайт, а нам нужно всего три вещи: локальный
 *  заголовок файла, центральный каталог и корректная CRC32-сумма.
 *  Пишем сами (~90 строк) — это и меньше кода, и легко объяснить на
 *  защите: «DOCX — это ZIP; мы собираем его вручную, без зависимостей».
 * ============================================================================
 */

/** Таблица CRC32 — стандартный полином 0xEDB88320 (как в zip/pkzip). */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
  crc: number;
  offset: number;
}

/** Собрать ZIP-архив из набора файлов (без сжатия — STORE).
 *  Так делает и сам Word для XML-частей: они и так компактны.
 *  Текстовые части передаются строкой (UTF-8), бинарные — Uint8Array. */
export function buildZip(
  files: { name: string; content: string | Uint8Array }[]
): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const entries: ZipEntry[] = [];
  let offset = 0;

  const push = (arr: Uint8Array) => {
    chunks.push(arr);
    offset += arr.length;
  };

  const u16 = (v: number) => new Uint8Array([v & 0xff, (v >>> 8) & 0xff]);
  const u32 = (v: number) =>
    new Uint8Array([
      v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff,
    ]);

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const data =
      typeof file.content === 'string'
        ? enc.encode(file.content)
        : file.content;
    const crc = crc32(data);
    entries.push({ name: file.name, data, crc, offset });

    // Локальный заголовок файла (Local File Header, сигнатура PK\x03\x04)
    push(u32(0x04034b50));
    push(u16(20)); // версия
    push(u16(0x0800)); // флаги: бит 11 — UTF-8 имена файлов
    push(u16(0)); // метод: STORE
    push(u16(0)); push(u16(0x0021)); // время 00:00:00, валидная MS-DOS дата 1980-01-01
    push(u32(crc));
    push(u32(data.length));
    push(u32(data.length));
    push(u16(nameBytes.length));
    push(u16(0)); // длина доп. поля
    push(nameBytes);
    push(data);
  }

  // Центральный каталог. Порядок полей строго по спецификации PKWARE
  // (46 байт + имя): sig, verMade, verNeed, flags, method, time, date,
  // crc, csize, usize, nameLen, extraLen, commentLen, diskStart,
  // intAttr(2), extAttr(4), offset, name.
  const cdStart = offset;
  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    push(u32(0x02014b50)); // сигнатура центрального заголовка
    push(u16(20)); // версия создателя
    push(u16(20)); // версия для чтения
    push(u16(0x0800)); // флаги: бит 11 — UTF-8 имена файлов
    push(u16(0)); // метод: STORE
    push(u16(0)); // время
    push(u16(0x0021)); // валидная MS-DOS дата 1980-01-01
    push(u32(e.crc));
    push(u32(e.data.length));
    push(u32(e.data.length));
    push(u16(nameBytes.length));
    push(u16(0)); // длина доп. поля
    push(u16(0)); // длина комментария
    push(u16(0)); // номер диска
    push(u16(0)); // внутренние атрибуты
    push(u32(0)); // внешние атрибуты
    push(u32(e.offset)); // смещение локального заголовка
    push(nameBytes);
  }
  const cdSize = offset - cdStart;

  // Конец каталога (End of Central Directory)
  push(u32(0x06054b50));
  push(u16(0)); push(u16(0)); // диск
  push(u16(entries.length));
  push(u16(entries.length));
  push(u32(cdSize));
  push(u32(cdStart));
  push(u16(0));

  const out = new Uint8Array(offset);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
