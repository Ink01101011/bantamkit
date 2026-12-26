/**
 * The generated document fixtures of the eval harness (#316 J105-PT59, `evalrun.py`'s
 * `document_setup:`): written once here and compiled to Python by crabpot. A task declares a
 * generator, not a file; the bytes are a pure function of the declaration, and an expected answer is
 * read back out of the file that was just built.
 *
 * The archive is written here, byte for byte as `zipfile` writes a `ZIP_STORED` member from a
 * `ZipInfo` of 1980-01-01 with `create_system` 0.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { PyBuiltinValueError, pyBool, pyGet, pyInt, pyItem, pyIter, pyStr } from './contractseams.js';
import { columnLetter, extract } from './docread.js';
import { crc32 } from './docseams.js';
import { DocumentReadError } from './docerror.js';
import { pyCellParts, pyColumnNumber, pyDraw, pyIntBounds, pyIsDict, pyIsInt, pyType } from './evalseams.js';
import { EvalConfigError, leadsOut, runFolder } from './evaltasks.js';
import { pyJoin, pyParent } from './memory/pyfs.js';
import { cmpCodepoint, pyLower, pyRepr } from './pysem.js';

/**
 * A `document_setup:` declaration the harness cannot build.
 *
 * Raised at setup, BEFORE the agent runs, and left to ESCAPE `run_task`: a run that starts with no
 * document and scores `wrong-answer` measures nothing and blames the model for the declaration.
 */
export class DocumentSetupError extends EvalConfigError {}

export const DOCUMENT_SUFFIXES: readonly string[] = ['xlsx', 'docx'];
export const DOCUMENT_COLUMN_KINDS: readonly string[] = ['key', 'choice', 'int'];

const ENTRY_KEYS: readonly string[] = ['answers', 'columns', 'path', 'rows', 'seed', 'sheets'];
const SHEET_KEYS: readonly string[] = ['columns', 'name', 'rows'];
const COLUMN_KEYS: readonly string[] = ['high', 'kind', 'low', 'name', 'prefix', 'values', 'width'];

const CONTENT_TYPES =
  '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/' +
  'content-types"><Default Extension="xml" ContentType="application/xml"/>' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.' +
  'relationships+xml"/></Types>';
const ROOT_RELS_XLSX =
  '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/' +
  '2006/relationships"><Relationship Id="rIdWb" Type="http://schemas.openxmlformats.org/' +
  'officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
  '</Relationships>';
const ROOT_RELS_DOCX =
  '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/' +
  '2006/relationships"><Relationship Id="rIdDoc" Type="http://schemas.openxmlformats.org/' +
  'officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '</Relationships>';
const SHEET_NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const REL_NS = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const WORD_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

/** One materialised document. Sizes are MEASURED off the file that was just written. */
export class DocumentFixture {
  readonly name: string;
  readonly path: string;
  readonly fileBytes: number;
  readonly sha256: string;
  readonly textBytes: number;
  readonly rowCounts: readonly number[];
  readonly answers: Record<string, string>;

  constructor(
    name: string,
    path: string,
    fileBytes: number,
    sha256: string,
    textBytes: number,
    rowCounts: readonly number[],
    answers: Record<string, string>,
  ) {
    this.name = name;
    this.path = path;
    this.fileBytes = fileBytes;
    this.sha256 = sha256;
    this.textBytes = textBytes;
    this.rowCounts = rowCounts;
    this.answers = answers;
  }

  /** Extracted bytes / 4, off the EXTRACTED text, never `fileBytes`. */
  get estTokens(): number {
    return Math.floor(this.textBytes / 4);
  }
}

/** `repr(v)` of a value a declaration holds. */
function reprOf(v: unknown): string {
  return typeof v === 'string' ? pyRepr(v) : pyStr(v);
}

/** `sorted(set(mapping) - known)`. */
function unknownKeys(mapping: unknown, known: readonly string[]): string[] {
  const unknown: string[] = [];
  for (const key of pyIter(mapping)) {
    const text = pyStr(key);
    if (!known.includes(text)) unknown.push(text);
  }
  unknown.sort(cmpCodepoint);
  return unknown;
}

/** `'1'` to `String(count)`: every row number is written several times. */
function rowNumbers(count: number): string[] {
  const out: string[] = [];
  for (let i = 1; i <= count; i += 1) out.push(String(i));
  return out;
}

function xmlText(value: string): string {
  if (!value.includes('&') && !value.includes('<') && !value.includes('>')) return value;
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * One column's cells for the data rows `numbers`, as XML text, each a pure function of (seed, part,
 * column, row), by SHA-256. What the cells share (the column, its choices, a key's prefix and its
 * zeros) is read and escaped once and not once per cell: a corpus is 36,000 cells.
 */
function columnFields(seed: number, part: string, column: unknown, numbers: readonly string[]): string[] {
  const kind = pyItem(column, 'kind');
  const out: string[] = [];
  if (kind === 'key') {
    const prefix = xmlText(pyStr(pyGet(column, 'prefix', '')));
    const width = pyInt(pyGet(column, 'width', 6));
    // `f"{i:0{width}d}"` refuses a sign in the width.
    if (width < 0) throw new PyBuiltinValueError(`Invalid format specifier '0${width}d' for object of type 'int'`);
    let digits = 0;
    let head = prefix;
    for (const number of numbers) {
      if (number.length !== digits) {
        digits = number.length;
        head = prefix + '0'.repeat(width > digits ? width - digits : 0);
      }
      out.push(head + number);
    }
    return out;
  }
  const head = `${seed}|${part}|${pyStr(pyItem(column, 'name'))}|`;
  if (kind === 'choice') {
    const values = pyIter(pyItem(column, 'values')).map((value) => xmlText(pyStr(value)));
    for (const number of numbers) out.push(values[pyDraw(head + number, values.length)]!);
    return out;
  }
  const low = pyInt(pyItem(column, 'low'));
  const span = pyInt(pyItem(column, 'high')) - low + 1;
  for (const number of numbers) out.push(String(low + pyDraw(head + number, span)));
  return out;
}

/**
 * Row 1 is the header, so declared data row `i` is spreadsheet row `i + 1`. Every row is declared,
 * with no gaps, so a spreadsheet row number is its rendered index + 1.
 */
function sheetXml(seed: number, name: string, columns: unknown[], rows: number): string {
  const header = columns
    .map((col, c) => `<c r="${columnLetter(c)}1" t="inlineStr"><is><t>${xmlText(pyStr(pyItem(col, 'name')))}</t></is></c>`)
    .join('');
  const numbers = rowNumbers(rows + 1);
  const data = numbers.slice(0, rows);
  // Each column as what stands before a cell's row number, after it, after its value, and the values.
  const cells = columns.map((col, c): [string, string, string, string[]] => {
    const open = `<c r="${columnLetter(c)}`;
    const values = columnFields(seed, name, col, data);
    // inlineStr, not a shared-string table, so a row's bytes are a function of that row.
    if (pyItem(col, 'kind') === 'int') return [open, '"><v>', '</v></c>', values];
    return [open, '" t="inlineStr"><is><t>', '</t></is></c>', values];
  });
  // One join over the pieces, with no text built per cell.
  const out = ['<row r="1">', header, '</row>'];
  for (let i = 0; i < rows; i += 1) {
    const number = numbers[i + 1]!;
    out.push('<row r="', number, '">');
    for (const [open, afterNumber, afterValue, values] of cells) out.push(open, number, afterNumber, values[i]!, afterValue);
    out.push('</row>');
  }
  return out.join('');
}

function xlsxMembers(entry: unknown): [string, string][] {
  const seed = pyInt(pyItem(entry, 'seed'));
  const members: [string, string][] = [
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', ROOT_RELS_XLSX],
  ];
  const decls: string[] = [];
  const rels: string[] = [];
  const sheets = pyIter(pyItem(entry, 'sheets'));
  for (let i = 0; i < sheets.length; i += 1) {
    const sheet = sheets[i];
    const rid = `rId${i + 1}`;
    decls.push(`<sheet name="${xmlText(pyStr(pyItem(sheet, 'name')))}" sheetId="${i + 1}" r:id="${rid}"/>`);
    rels.push(
      `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/` +
        `officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    );
    const body = sheetXml(seed, pyStr(pyItem(sheet, 'name')), pyIter(pyItem(sheet, 'columns')), pyInt(pyItem(sheet, 'rows')));
    members.push([`xl/worksheets/sheet${i + 1}.xml`, `<worksheet ${SHEET_NS}><sheetData>${body}</sheetData></worksheet>`]);
  }
  members.push(['xl/workbook.xml', `<workbook ${SHEET_NS} ${REL_NS}><sheets>${decls.join('')}</sheets></workbook>`]);
  members.push([
    'xl/_rels/workbook.xml.rels',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/' +
      `relationships">${rels.join('')}</Relationships>`,
  ]);
  return members;
}

/** One paragraph per row, fields joined by ", ": a `.docx` paragraph reads as one field. */
function docxMembers(entry: unknown): [string, string][] {
  const seed = pyInt(pyItem(entry, 'seed'));
  const columns = pyIter(pyItem(entry, 'columns'));
  const header = xmlText(columns.map((col) => pyStr(pyItem(col, 'name'))).join(', '));
  const rows = pyInt(pyItem(entry, 'rows'));
  const numbers = rowNumbers(rows);
  const values = columns.map((col) => columnFields(seed, 'document', col, numbers));
  const lines = [header];
  for (let i = 0; i < rows; i += 1) lines.push(values.map((column) => column[i]!).join(', '));
  const body = lines.map((line) => `<w:p><w:r><w:t>${line}</w:t></w:r></w:p>`).join('');
  return [
    ['[Content_Types].xml', CONTENT_TYPES],
    ['_rels/.rels', ROOT_RELS_DOCX],
    ['word/document.xml', `<w:document ${WORD_NS}><w:body>${body}</w:body></w:document>`],
  ];
}

/** Each `[value, bytes]` of `fields` as a little-endian field. */
function record(fields: [number, number][]): Buffer {
  let out = '';
  for (const [value, width] of fields) {
    let rest = value;
    for (let i = 0; i < width; i += 1) {
      out += String.fromCharCode(rest % 256);
      rest = Math.floor(rest / 256);
    }
  }
  // latin1: one byte per character.
  return Buffer.from(out, 'latin1');
}

/** A stored zip of `members` with ASCII names, dated 1980-01-01, as `zipfile` writes it. */
function storedZip(members: [string, string][]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  let centralSize = 0;
  for (const [name, payload] of members) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(payload, 'utf8');
    const crc = crc32(data);
    // version needed 2.0, no flags, stored, time 0, date 1980-01-01.
    const common: [number, number][] = [
      [20, 2], [0, 2], [0, 2], [0, 2], [33, 2], [crc, 4], [data.length, 4], [data.length, 4], [nameBytes.length, 2], [0, 2],
    ];
    const local = record([[0x04034b50, 4], ...common]);
    parts.push(local, nameBytes, data);
    // made by 2.0 on system 0; no comment, disk 0, no internal attributes; `?rw-------`.
    const entry = record([[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0o600 * 65536, 4], [offset, 4]]);
    central.push(entry, nameBytes);
    centralSize += entry.length + nameBytes.length;
    offset += local.length + nameBytes.length + data.length;
  }
  const end = record([
    [0x06054b50, 4], [0, 2], [0, 2], [members.length, 2], [members.length, 2], [centralSize, 4], [offset, 4], [0, 2],
  ]);
  return Buffer.concat([...parts, ...central, end]);
}

/** The file's bytes, a pure function of the (already validated) declaration. */
export function buildDocument(entry: unknown): Uint8Array {
  const members = pyStr(pyItem(entry, 'path')).endsWith('.xlsx') ? xlsxMembers(entry) : docxMembers(entry);
  return storedZip(members);
}

function fail(entry: unknown, message: string): never {
  const where = pyIsDict(entry) ? pyGet(entry, 'path', '<no path>') : entry;
  throw new DocumentSetupError(`document_setup entry ${reprOf(where)}: ${message}`);
}

function checkColumn(entry: unknown, where: string, column: unknown): void {
  if (!pyIsDict(column)) fail(entry, `${where} column must be a mapping, got ${pyType(column)}`);
  const unknown = unknownKeys(column, COLUMN_KEYS);
  if (unknown.length > 0) {
    fail(entry, `${where} column has unknown keys ${pyStr(unknown)}; known: ${pyStr(COLUMN_KEYS)}`);
  }
  const name = pyGet(column, 'name', null);
  if (typeof name !== 'string' || name === '') fail(entry, `${where} column needs a non-empty string 'name'`);
  const kind = pyGet(column, 'kind', null);
  if (typeof kind !== 'string' || !DOCUMENT_COLUMN_KINDS.includes(kind)) {
    fail(
      entry,
      `${where} column ${pyRepr(name)} has kind ${reprOf(kind)}, supported are ${DOCUMENT_COLUMN_KINDS.join(', ')}`,
    );
  }
  if (kind === 'choice') {
    const values = pyGet(column, 'values', null);
    if (!Array.isArray(values) || values.length === 0) {
      fail(entry, `${where} column ${pyRepr(name)} kind 'choice' needs a non-empty 'values'`);
    }
  }
  if (kind === 'int') {
    const bounds = pyIntBounds(column as Record<string, unknown>);
    if (bounds === null) fail(entry, `${where} column ${pyRepr(name)} kind 'int' needs integer low/high`);
    const [low, high] = bounds;
    if (low > high) fail(entry, `${where} column ${pyRepr(name)} has low ${low} > high ${high}`);
  }
}

function checkRowsAndColumns(entry: unknown, where: string, holder: unknown): void {
  const rows = pyGet(holder, 'rows', null);
  if (!pyIsInt(rows) || (rows as number) < 1) fail(entry, `${where} needs an integer 'rows' >= 1, got ${reprOf(rows)}`);
  const columns = pyGet(holder, 'columns', null);
  if (!Array.isArray(columns) || columns.length === 0) fail(entry, `${where} needs a non-empty 'columns' list`);
  for (const column of columns) checkColumn(entry, where, column);
}

/** `PurePosixPath(path).suffix.lower().lstrip('.')`, from the parts of `path`. */
function suffixOf(parts: readonly string[]): string {
  const name = parts.length > 0 ? parts[parts.length - 1]! : '';
  const at = name.lastIndexOf('.');
  if (at <= 0 || at >= name.length - 1) return '';
  return pyLower(name.slice(at + 1));
}

/**
 * Reject a declaration the generator cannot build, naming the key that is wrong. Unknown keys are
 * an error: an ignored `row:` for `rows:` builds a document of the wrong size and the run still scores.
 */
export function validateDocumentEntry(entry: unknown): void {
  if (!pyIsDict(entry)) fail(entry, `must be a mapping, got ${pyType(entry)}`);
  const unknown = unknownKeys(entry, ENTRY_KEYS);
  if (unknown.length > 0) fail(entry, `unknown keys ${pyStr(unknown)}; known: ${pyStr(ENTRY_KEYS)}`);
  const path = pyGet(entry, 'path', null);
  if (typeof path !== 'string' || path === '') fail(entry, "needs a non-empty string 'path'");
  const parts = path.split('/').filter((part) => part !== '' && part !== '.');
  if (path.startsWith('/') || parts.includes('..')) fail(entry, "'path' must be relative and must not escape the workdir");
  const suffix = suffixOf(parts);
  if (!DOCUMENT_SUFFIXES.includes(suffix)) {
    fail(
      entry,
      `suffix ${pyRepr(suffix === '' ? 'none' : suffix)} is not readable; supported are ${DOCUMENT_SUFFIXES.join(', ')}`,
    );
  }
  const seed = pyGet(entry, 'seed', null);
  if (!pyIsInt(seed)) fail(entry, `needs an integer 'seed', got ${reprOf(seed)}`);
  const keys = pyIter(entry);
  if (suffix === 'xlsx') {
    if (keys.includes('rows') || keys.includes('columns')) {
      fail(entry, "an .xlsx declares 'sheets:', not top-level 'rows'/'columns'");
    }
    const sheets = pyGet(entry, 'sheets', null);
    if (!Array.isArray(sheets) || sheets.length === 0) fail(entry, "needs a non-empty 'sheets' list");
    const seen: string[] = [];
    for (const sheet of sheets) {
      if (!pyIsDict(sheet)) fail(entry, `sheet must be a mapping, got ${pyType(sheet)}`);
      const extra = unknownKeys(sheet, SHEET_KEYS);
      if (extra.length > 0) fail(entry, `sheet has unknown keys ${pyStr(extra)}; known: ${pyStr(SHEET_KEYS)}`);
      const name = pyGet(sheet, 'name', null);
      if (typeof name !== 'string' || name === '') fail(entry, "every sheet needs a non-empty string 'name'");
      if (seen.includes(name)) fail(entry, `duplicate sheet name ${pyRepr(name)}; \`Document.part\` resolves by name`);
      seen.push(name);
      checkRowsAndColumns(entry, `sheet ${pyRepr(name)}`, sheet);
    }
  } else {
    if (keys.includes('sheets')) fail(entry, "a .docx declares top-level 'rows'/'columns', not 'sheets:'");
    checkRowsAndColumns(entry, 'document', entry);
  }
  const given = pyGet(entry, 'answers', null);
  if (pyBool(given)) {
    if (!pyIsDict(given)) fail(entry, `'answers' must be a mapping of label -> 'part!CELL', got ${reprOf(given)}`);
    for (const label of pyIter(given)) {
      const address = pyItem(given, pyStr(label));
      if (typeof address !== 'string' || !address.includes('!')) {
        fail(entry, `answer ${reprOf(label)} must be 'part!CELL', got ${reprOf(address)}`);
      }
    }
  }
}

/** Read the answer OUT OF the document that was just built, never off the declaration. */
function resolveAnswer(doc: ReturnType<typeof extract>, entry: unknown, label: string, address: string): string {
  const bang = address.indexOf('!');
  const partKey = address.slice(0, bang);
  const [letters, digits] = pyCellParts(address.slice(bang + 1));
  if (letters === '' || digits === '') {
    fail(entry, `answer ${pyRepr(label)} address ${pyRepr(address)} is not a cell reference`);
  }
  let part;
  try {
    part = doc.part(partKey);
  } catch (error) {
    if (!(error instanceof DocumentReadError)) throw error;
    fail(entry, `answer ${pyRepr(label)}: ${error.message}`);
  }
  const index = pyInt(digits) - 1;
  if (!(index >= 0 && index < part.rowCount)) {
    fail(entry, `answer ${pyRepr(label)} names row ${digits} but part ${pyRepr(part.name)} renders ${part.rowCount} rows`);
  }
  const column = pyColumnNumber(letters);
  const fields = part.rows[index]!.split('\t');
  if (!(column > 0 && column <= fields.length)) {
    fail(
      entry,
      `answer ${pyRepr(label)} names column ${letters} but row ${digits} of ${pyRepr(part.name)} has ${fields.length} fields`,
    );
  }
  return fields[column - 1]!;
}

/** Per task and per config under the run's `workdir`; nothing is deleted afterwards. */
export function documentDir(workdir: string, task: unknown, config: string): string {
  return runFolder(workdir, task, config, 'docs');
}

/** Validate, build and write every `document_setup:` entry. Raises before the agent runs. */
export function materialiseDocuments(task: unknown, workdir: string, config: string): DocumentFixture[] {
  const declared = pyGet(task, 'document_setup', null);
  const entries = pyBool(declared) ? declared : [];
  if (!Array.isArray(entries)) {
    throw new DocumentSetupError(
      `task ${reprOf(pyGet(task, 'name', null))}: document_setup must be a list, got ${pyType(entries)}`,
    );
  }
  const target = documentDir(workdir, task, config);
  const fixtures: DocumentFixture[] = [];
  for (const entry of entries) {
    validateDocumentEntry(entry);
    const name = pyStr(pyItem(entry, 'path'));
    const path = pyJoin(target, name);
    if (leadsOut(workdir, path)) fail(entry, `'path' must not escape the workdir, and ${path} is a link, or is behind one`);
    mkdirSync(pyParent(path), { recursive: true });
    const payload = buildDocument(entry);
    writeFileSync(path, payload);
    const doc = extract(path);
    const answers: Record<string, string> = {};
    const given = pyGet(entry, 'answers', null);
    if (pyBool(given)) {
      for (const label of pyIter(given)) {
        const key = pyStr(label);
        answers[key] = resolveAnswer(doc, entry, key, pyStr(pyItem(given, key)));
      }
    }
    const rowCounts = doc.parts.map((p) => p.rowCount);
    const sha256 = createHash('sha256').update(payload).digest('hex');
    fixtures.push(new DocumentFixture(name, path, payload.length, sha256, doc.textBytes, rowCounts, answers));
  }
  return fixtures;
}
