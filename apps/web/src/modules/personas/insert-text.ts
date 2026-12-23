// The one way the editor's text changes from code (ADR-0126): a paste converted from HTML, a
// formatting action, and any later feature that inserts text. It goes through the browser's own
// editing, so ⌘Z / Ctrl+Z undoes it and the `TextArea`'s `onChange` tells the Draft.

/**
 * Replaces `textarea`'s selection with `text`, unless that would make it longer than `maxLength`
 * (counted as the `maxLength` attribute counts, in UTF-16 units): then nothing changes and it
 * answers false, for the caller to say why. The textarea should have focus: `execCommand` acts on
 * the focused element. Where it answers false or is missing (jsdom), `setRangeText` and an
 * `input` event do the same, without the undo.
 */
export function insertText(
  textarea: HTMLTextAreaElement,
  text: string,
  maxLength: number,
): boolean {
  const { value, selectionStart: start, selectionEnd: end } = textarea;

  if (value.length - (end - start) + text.length > maxLength) return false;

  // `execCommand` is deprecated but still the only edit the browser's undo history records. jsdom
  // doesn't have it at all.
  const document = textarea.ownerDocument;

  if ('execCommand' in document && document.execCommand('insertText', false, text)) {
    return true;
  }

  textarea.setRangeText(text, start, end, 'end');
  textarea.dispatchEvent(new Event('input', { bubbles: true }));

  return true;
}
