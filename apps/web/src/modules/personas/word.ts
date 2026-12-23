import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  LevelFormat,
  LineRuleType,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ILevelsOptions,
  type INumberingOptions,
  type IParagraphOptions,
} from 'docx';
import {
  PAPER,
  PX_PER_PT,
  markdownTokens,
  type MarkdownToken,
  type PaperSize,
} from '../../design-system';

// The Word export (GLOSSARY.md's Export, ADR-0126): a Document's Markdown written as a `.docx`, a
// second renderer beside the browser's. It reads `markdownTokens`, which has already made links
// their text and images their alt text, and applies no rule of its own. Its page comes from
// `PAPER`, every other size from the print tokens (`readPrintSizes`): none is written here.
// `ExportMenu` loads this file with `docx` in a chunk of their own, on first use.

/** The print tokens' sizes, in points, and the first family of their font. */
export interface PrintSizes {
  readonly fontFamily: string;
  readonly fontSizeBody: number;
  readonly lineHeightBody: number;
  readonly fontSizeName: number;
  readonly fontSizeSection: number;
  readonly fontSizeSubsection: number;
  readonly spaceBlock: number;
  readonly spaceSection: number;
  readonly spaceSubsection: number;
  readonly spaceListItem: number;
  readonly indentList: number;
}

/** A print token the page's stylesheet doesn't give a value the export can use. */
export class PrintTokenUnreadable extends Error {
  override name = 'PrintTokenUnreadable';
}

/**
 * The print tokens (`tokens.css`) as the page's stylesheet has them: each size in points (they're
 * all `pt`), and the first family of `--ds-print-font-family`. A token that doesn't read as a
 * number, or no family, throws rather than be written.
 */
export function readPrintSizes(): PrintSizes {
  const style = getComputedStyle(document.documentElement);

  const size = (token: string) => {
    const value = Number.parseFloat(style.getPropertyValue(token));

    if (Number.isNaN(value)) throw new PrintTokenUnreadable(`${token} isn't a size`);

    return value;
  };

  const [first = ''] = style.getPropertyValue('--ds-print-font-family').split(',');
  const fontFamily = first.trim().replace(/^["']|["']$/g, '');

  if (fontFamily === '') throw new PrintTokenUnreadable('--ds-print-font-family has no family');

  return {
    fontFamily,
    fontSizeBody: size('--ds-print-font-size-body'),
    lineHeightBody: size('--ds-print-line-height-body'),
    fontSizeName: size('--ds-print-font-size-name'),
    fontSizeSection: size('--ds-print-font-size-section'),
    fontSizeSubsection: size('--ds-print-font-size-subsection'),
    spaceBlock: size('--ds-print-space-block'),
    spaceSection: size('--ds-print-space-section'),
    spaceSubsection: size('--ds-print-space-subsection'),
    spaceListItem: size('--ds-print-space-list-item'),
    indentList: size('--ds-print-indent-list'),
  };
}

/** Word's monospaced font, for code, as the screen's is the system's. */
const CODE_FONT = 'Courier New';

/** Points in twentieths of a point (twips), Word's unit for page sizes, spacing and indents. */
const twips = (points: number) => Math.round(points * 20);

/** Points in half-points, Word's unit for font sizes. */
const halfPoints = (points: number) => Math.round(points * 2);

/** The divider's line, as thick as the screen's 1px, in eighths of a point (Word's unit for borders). */
const RULE_WIDTH = Math.round(8 / PX_PER_PT);

type Block = Paragraph | Table;

type Numbering = INumberingOptions['config'][number];

/** Word's nine list levels, each indented one more step, numbered or bulleted. */
function listLevels(ordered: boolean, start: number, sizes: PrintSizes): ILevelsOptions[] {
  return Array.from({ length: 9 }, (_, level) => ({
    level,
    format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
    text: ordered ? `%${level + 1}.` : '•',
    alignment: AlignmentType.START,
    start,
    style: {
      paragraph: {
        indent: { left: twips(sizes.indentList * (level + 1)), hanging: twips(sizes.indentList) },
      },
    },
  }));
}

/** The formatting an inline run is under. */
interface RunFormat {
  readonly bold: boolean;
}

/**
 * An inline token's children as Word runs: bold, italic and struck through as markdown-it marks
 * them, inline code in Courier New at the body size, a soft break a space and a hard one a break.
 */
function runs(inline: MarkdownToken, sizes: PrintSizes, format: RunFormat): TextRun[] {
  let bold = 0;
  let italics = 0;
  let strike = 0;
  const out: TextRun[] = [];

  const styled = () => ({
    bold: format.bold || bold > 0,
    italics: italics > 0,
    strike: strike > 0,
  });

  for (const child of inline.children ?? []) {
    if (child.type === 'strong_open') bold += 1;
    else if (child.type === 'strong_close') bold -= 1;
    else if (child.type === 'em_open') italics += 1;
    else if (child.type === 'em_close') italics -= 1;
    else if (child.type === 's_open') strike += 1;
    else if (child.type === 's_close') strike -= 1;
    else if (child.type === 'text') out.push(new TextRun({ text: child.content, ...styled() }));
    else if (child.type === 'code_inline') {
      out.push(
        new TextRun({
          text: child.content,
          font: CODE_FONT,
          size: halfPoints(sizes.fontSizeBody),
          ...styled(),
        }),
      );
    } else if (child.type === 'softbreak') out.push(new TextRun({ text: ' ', ...styled() }));
    else if (child.type === 'hardbreak') out.push(new TextRun({ break: 1 }));
  }

  return out;
}

/** A list the walk is inside: its numbering and whether its current item has its marker yet. */
interface OpenList {
  readonly reference: string;
  marked: boolean;
}

/** An open table's rows so far, the row being read, and whether it's the header. */
interface OpenTable {
  readonly rows: TableRow[];
  cells: TableCell[];
  header: boolean;
}

/** The Document's blocks and the numbering its lists use, from its tokens. */
function blocks(tokens: readonly MarkdownToken[], sizes: PrintSizes) {
  const out: Block[] = [];
  const numbering: Numbering[] = [];
  const lists: OpenList[] = [];
  let quotes = 0;
  let heading: string | undefined;
  let table: OpenTable | undefined;

  const body = (after = sizes.spaceBlock): IParagraphOptions['spacing'] => ({
    line: twips(sizes.lineHeightBody),
    lineRule: LineRuleType.EXACT,
    after: twips(after),
  });

  // Lists and blockquotes indent by the list indent, one step for each they're inside.
  const indent = (steps: number) => ({ left: twips(sizes.indentList * steps) });

  const paragraph = (inline: MarkdownToken): Paragraph => {
    const children = runs(inline, sizes, { bold: false });

    if (heading !== undefined) {
      return new Paragraph({
        heading:
          heading === 'h1'
            ? HeadingLevel.HEADING_1
            : heading === 'h2'
              ? HeadingLevel.HEADING_2
              : HeadingLevel.HEADING_3,
        children,
      });
    }

    const list = lists.at(-1);

    if (list === undefined) {
      return new Paragraph({ spacing: body(), indent: indent(quotes), children });
    }

    const steps = quotes + lists.length;

    if (list.marked) {
      return new Paragraph({
        spacing: body(sizes.spaceListItem),
        indent: indent(steps),
        children,
      });
    }

    list.marked = true;

    return new Paragraph({
      numbering: { reference: list.reference, level: lists.length - 1 },
      spacing: body(sizes.spaceListItem),
      indent: { ...indent(steps), hanging: twips(sizes.indentList) },
      children,
    });
  };

  for (const token of tokens) {
    switch (token.type) {
      case 'heading_open':
        heading = token.tag;
        break;
      case 'heading_close':
        heading = undefined;
        break;
      case 'blockquote_open':
        quotes += 1;
        break;
      case 'blockquote_close':
        quotes -= 1;
        break;
      case 'bullet_list_open':
      case 'ordered_list_open': {
        const reference = `list-${numbering.length}`;
        const ordered = token.type === 'ordered_list_open';
        const start = Number(token.attrGet('start') ?? 1);

        numbering.push({ reference, levels: listLevels(ordered, start, sizes) });
        lists.push({ reference, marked: false });
        break;
      }

      case 'bullet_list_close':
      case 'ordered_list_close':
        lists.pop();
        break;
      case 'list_item_open': {
        const list = lists.at(-1);

        if (list) list.marked = false;
        break;
      }

      case 'table_open':
        table = { rows: [], cells: [], header: false };
        break;
      case 'thead_open':
        if (table) table.header = true;
        break;
      case 'thead_close':
        if (table) table.header = false;
        break;
      case 'tr_close':
        if (table) {
          table.rows.push(new TableRow({ tableHeader: table.header, children: table.cells }));
          table.cells = [];
        }

        break;
      case 'table_close':
        if (table) {
          out.push(
            new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: table.rows }),
          );
          table = undefined;
        }

        break;
      case 'inline':
        if (table) {
          const cell = new Paragraph({
            spacing: body(0),
            children: runs(token, sizes, { bold: table.header }),
          });

          table.cells.push(new TableCell({ children: [cell] }));
        } else {
          out.push(paragraph(token));
        }

        break;
      case 'fence':
      case 'code_block': {
        const lines = token.content.replace(/\n$/, '').split('\n');

        out.push(
          new Paragraph({
            spacing: body(),
            indent: indent(quotes + lists.length),
            children: lines.map(
              (line, index) =>
                new TextRun({
                  text: line,
                  font: CODE_FONT,
                  size: halfPoints(sizes.fontSizeBody),
                  break: index === 0 ? undefined : 1,
                }),
            ),
          }),
        );
        break;
      }

      case 'hr':
        out.push(
          new Paragraph({
            border: {
              bottom: { style: BorderStyle.SINGLE, size: RULE_WIDTH, color: 'auto', space: 0 },
            },
            spacing: { before: twips(sizes.spaceSection), after: twips(sizes.spaceSection) },
          }),
        );
        break;
      default:
        break;
    }
  }

  return { children: out, numbering };
}

/** A heading's style: bold, at its print size, with its space before and the block's after. */
const headingStyle = (size: number, before: number, sizes: PrintSizes) => ({
  run: {
    font: sizes.fontFamily,
    size: halfPoints(size),
    bold: true,
    italics: false,
    color: 'auto',
  },
  paragraph: { spacing: { before: twips(before), after: twips(sizes.spaceBlock) } },
});

/**
 * A Document's Markdown as a Word file at `paperSize`: `#`, `##` and `###` as Heading 1–3 (deeper
 * ones as Heading 3), real Word lists, bold and italic runs, blockquotes indented, code in Courier
 * New, `---` a bottom border and tables as Word tables, sized by `sizes` (`readPrintSizes()`).
 */
export async function toWord(text: string, paperSize: PaperSize, sizes: PrintSizes): Promise<Blob> {
  const paper = PAPER[paperSize];
  const margin = twips(paper.margin);
  const { children, numbering } = blocks(markdownTokens(text), sizes);

  const document = new Document({
    styles: {
      default: {
        document: { run: { font: sizes.fontFamily, size: halfPoints(sizes.fontSizeBody) } },
        heading1: headingStyle(sizes.fontSizeName, 0, sizes),
        heading2: headingStyle(sizes.fontSizeSection, sizes.spaceSection, sizes),
        heading3: headingStyle(sizes.fontSizeSubsection, sizes.spaceSubsection, sizes),
      },
    },
    numbering: { config: numbering },
    sections: [
      {
        properties: {
          page: {
            size: { width: twips(paper.width), height: twips(paper.height) },
            margin: { top: margin, right: margin, bottom: margin, left: margin },
          },
        },
        // A body needs a paragraph, even an empty one.
        children: children.length === 0 ? [new Paragraph({})] : children,
      },
    ],
  });

  return Packer.toBlob(document);
}
