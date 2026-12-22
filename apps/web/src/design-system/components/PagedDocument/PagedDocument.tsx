import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { PAPER, PX_PER_PT, type PaperSize } from '../../paper';
import { MarkdownDocument, MarkdownFrame } from '../MarkdownDocument/MarkdownDocument';
import styles from './PagedDocument.module.css';
import { paginate, type Block, type Part } from './paginate';

/** Below this width, in CSS pixels, a sheet would be too small to read: the text reflows instead. */
const NARROW = 400;

/** How long the text must stay unchanged before it's measured again, in milliseconds. */
const SETTLE = 500;

/** The attribute on the one copy that prints: the print CSS keys on it, never on a class. */
const PRINTS = { 'data-prints': '' };

export interface PagedDocumentProps {
  /** The Document's Markdown. */
  readonly text: string;
  /** The account's Paper size, or undefined while it's being read: then the text just reflows. */
  readonly paperSize: PaperSize | undefined;
  /** The sheets' region's name ("Pages"). */
  readonly label: string;
  /** What's under each sheet ("Page 1 of 2"). */
  readonly pageLabel: (page: number, count: number) => string;
  /** What's under the reflowed text when it's too narrow for sheets ("2 pages"). */
  readonly pageCountLabel: (count: number) => string;
}

/** One measure's sheets: their clones of the measuring copy's blocks, at the size measured. */
interface Measured {
  readonly paperSize: PaperSize;
  readonly sheets: ReadonlyArray<{ readonly height: number; readonly nodes: readonly Node[] }>;
}

const top = (element: Element) => element.getBoundingClientRect().top;

/** From `element`'s top to `next`'s, or the last one's own height plus its bottom margin. */
const extent = (element: Element, next: Element | undefined) =>
  next
    ? top(next) - top(element)
    : element.getBoundingClientRect().height +
      (Number.parseFloat(getComputedStyle(element).marginBottom) || 0);

/** A top-level block as `paginate` needs it. */
const toBlock = (element: Element, next: Element | undefined): Block => {
  const height = extent(element, next);

  if (element.tagName === 'UL' || element.tagName === 'OL') {
    const items = [...element.children];

    return {
      height,
      items: items.map((item, index) => {
        const after = items[index + 1];

        return after ? top(after) - top(item) : item.getBoundingClientRect().height;
      }),
    };
  }

  return /^H[1-6]$/.test(element.tagName) ? { height, heading: true } : { height };
};

/** A clone of the part's block, holding only its items when it's part of a split list. */
const clonePart = (elements: readonly Element[], { block, items }: Part): Node[] => {
  const original = elements[block];

  if (!original) return [];

  const clone = original.cloneNode(true);

  if (items && clone instanceof HTMLElement) {
    [...clone.children].forEach((item, index) => {
      if (index < items.start || index >= items.end) item.remove();
    });

    // An ordered list continued on the next sheet keeps its numbers.
    if (
      items.start > 0 &&
      clone instanceof HTMLOListElement &&
      original instanceof HTMLOListElement
    ) {
      clone.start = original.start + items.start;
    }
  }

  return [clone];
};

/**
 * A Document as the pages it prints on (ADR-0126): sheets of the Paper size, each with its page
 * number under it, scaled to fit the column. Too narrow for sheets, or while the Paper size is
 * unknown, it's the text reflowed instead, with the count of pages under it once there's a size.
 *
 * It renders the Document up to three times, and a screen reader meets it once: a measuring copy
 * off screen at the sheet's width (hidden from everyone), which the sheets clone their blocks from;
 * the copy that prints (marked `data-prints`, hidden on screen), and what shows. When the reflowed
 * text shows, it's the copy that prints. With a Paper size, `@page` sets the paper the browser
 * prints on, so its page breaks land where the sheets' do. It shows no words of its own.
 */
export function PagedDocument({
  text,
  paperSize,
  label,
  pageLabel,
  pageCountLabel,
}: PagedDocumentProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [measured, setMeasured] = useState<Measured | null>(null);

  // The column's width: a resize only rescales the sheets.
  useLayoutEffect(() => {
    const root = rootRef.current;

    if (!root) return;

    const read = () => setWidth(root.getBoundingClientRect().width);

    read();

    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(read);

    observer.observe(root);

    return () => observer.disconnect();
  }, []);

  const measure = useEffectEvent(() => {
    const article = measureRef.current?.querySelector('article');

    if (!paperSize || !article) return;

    const elements = [...article.children];
    const blocks = elements.map((element, index) => toBlock(element, elements[index + 1]));
    const paper = PAPER[paperSize];
    const sheets = paginate(blocks, (paper.height - 2 * paper.margin) * PX_PER_PT);

    setMeasured({
      paperSize,
      sheets: sheets.map((sheet) => ({
        height: sheet.height,
        nodes: sheet.parts.flatMap((part) => clonePart(elements, part)),
      })),
    });
  });

  // Once the web fonts are ready (they change every height), and at once on a new Paper size.
  useEffect(() => {
    if (!paperSize) return;

    let mounted = true;

    if ('fonts' in document) {
      void document.fonts.ready.then(() => {
        if (mounted) measure();
      });
    } else {
      measure();
    }

    return () => {
      mounted = false;
    };
  }, [paperSize]);

  // Again once the text stops changing.
  useEffect(() => {
    if (!paperSize) return;

    const timer = setTimeout(measure, SETTLE);

    return () => clearTimeout(timer);
  }, [text, paperSize]);

  const paper = paperSize ? PAPER[paperSize] : undefined;
  const narrow = width < NARROW;
  const showSheets = paperSize !== undefined && !narrow && measured !== null;

  return (
    <div ref={rootRef} className={styles.root}>
      {paper && (
        <>
          <style>{`@page { size: ${paper.width}pt ${paper.height}pt; margin: ${paper.margin}pt; }`}</style>
          <div
            ref={measureRef}
            className={styles.measure}
            style={{ width: (paper.width - 2 * paper.margin) * PX_PER_PT }}
            aria-hidden="true"
            inert
          >
            <MarkdownDocument text={text} paper />
          </div>
        </>
      )}
      {showSheets ? (
        <>
          <div role="region" aria-label={label} className={styles.sheets}>
            {measured.sheets.map((sheet, index) => (
              <Sheet
                // Replaced whole on each measure, so the index names the same page.
                key={index}
                nodes={sheet.nodes}
                contentHeight={sheet.height}
                paperSize={measured.paperSize}
                width={width}
                label={pageLabel(index + 1, measured.sheets.length)}
              />
            ))}
          </div>
          <div {...PRINTS} hidden>
            <MarkdownDocument text={text} paper />
          </div>
        </>
      ) : (
        <>
          <div {...PRINTS}>
            <MarkdownDocument text={text} />
          </div>
          {paperSize && measured && (
            <p className={styles.label}>{pageCountLabel(measured.sheets.length)}</p>
          )}
        </>
      )}
    </div>
  );
}

/** One sheet of paper, scaled to the column's width (never enlarged), with its label under it. */
function Sheet({
  nodes,
  contentHeight,
  paperSize,
  width,
  label,
}: {
  readonly nodes: readonly Node[];
  readonly contentHeight: number;
  readonly paperSize: PaperSize;
  readonly width: number;
  readonly label: string;
}) {
  const paper = PAPER[paperSize];
  const margin = paper.margin * PX_PER_PT;
  const sheetWidth = paper.width * PX_PER_PT;
  const sheetHeight = Math.max(paper.height * PX_PER_PT, contentHeight + 2 * margin);
  const scale = Math.min(1, width / sheetWidth);

  // React can't render the clones: they go in by hand, replacing whatever the last measure put.
  const fill = useCallback(
    (frame: HTMLDivElement | null) => {
      frame?.replaceChildren(...nodes);
    },
    [nodes],
  );

  return (
    <div className={styles.page}>
      <div
        className={styles.space}
        style={{ width: sheetWidth * scale, height: sheetHeight * scale }}
      >
        <div
          className={styles.sheet}
          style={{
            width: sheetWidth,
            height: sheetHeight,
            padding: margin,
            transform: `scale(${scale})`,
          }}
        >
          <MarkdownFrame ref={fill} />
        </div>
      </div>
      <p className={styles.label}>{label}</p>
    </div>
  );
}
