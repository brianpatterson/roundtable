// Which pasted HTML the editor converts to Markdown (ADR-0126): only HTML that carries structure,
// so Markdown copied from a code editor (HTML of styled spans) pastes as the text it is.

const STRUCTURE = 'h1, h2, h3, h4, h5, h6, ul, ol, li, strong, b, table';

const WORD_NAMESPACE = 'urn:schemas-microsoft-com:office';

const startsMso = (value: string | null) =>
  value !== null && value.split(/[\s;]+/).some((part) => part.trimStart().startsWith('mso-'));

/** Whether a word processor's marks are on `element`: a class or a style property starting `mso-`. */
const hasMsoMark = (element: Element) =>
  startsMso(element.getAttribute('class')) || startsMso(element.getAttribute('style'));

/**
 * Whether the clipboard's `html` carries structure worth converting: Word's markers (its Office
 * namespace on the root element, an `o:p` element, a class or style starting `mso-`), Google Docs'
 * (an id starting `docs-internal-guid`), or a heading, list, bold or table element. Parsed with
 * `DOMParser`, which runs no script and loads nothing.
 */
export function htmlHasStructure(html: string): boolean {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const root = parsed.documentElement;

  if (Array.from(root.attributes).some((attribute) => attribute.value.includes(WORD_NAMESPACE))) {
    return true;
  }

  if (parsed.querySelector(STRUCTURE) || parsed.querySelector('[id^="docs-internal-guid"]')) {
    return true;
  }

  const elements = Array.from(parsed.getElementsByTagName('*'));

  // The HTML parser keeps Word's `o:p` as an element of that name, which a selector can't match.
  return elements.some((element) => element.localName === 'o:p' || hasMsoMark(element));
}
