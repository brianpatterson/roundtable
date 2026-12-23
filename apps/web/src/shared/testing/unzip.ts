import { inflateRawSync } from 'node:zlib';

// A zip's files, read for tests: a `.docx` is a zip, and the Word export's tests read its
// `word/document.xml` back. Only what those files use: stored or deflated entries, found through
// the central directory. No package of its own; Node's zlib inflates (Vitest and Playwright both
// run in Node).

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

/** Every file in the zip `bytes`, by its path. Throws on anything it can't read. */
export function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const names = new TextDecoder();
  let end = bytes.byteLength - 22;

  // The end record comes last, before a comment of up to 64KB.
  while (end >= 0 && view.getUint32(end, true) !== END_OF_CENTRAL_DIRECTORY) end -= 1;

  if (end < 0) throw new Error('Not a zip: no end of central directory');

  const count = view.getUint16(end + 10, true);
  let entry = view.getUint32(end + 16, true);
  const files = new Map<string, Uint8Array>();

  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(entry, true) !== CENTRAL_DIRECTORY_ENTRY) {
      throw new Error(`No central directory entry at ${entry}`);
    }

    const method = view.getUint16(entry + 10, true);
    const compressedSize = view.getUint32(entry + 20, true);
    const nameLength = view.getUint16(entry + 28, true);
    const extraLength = view.getUint16(entry + 30, true);
    const commentLength = view.getUint16(entry + 32, true);
    const local = view.getUint32(entry + 42, true);
    const name = names.decode(bytes.subarray(entry + 46, entry + 46 + nameLength));

    if (view.getUint32(local, true) !== LOCAL_FILE_HEADER) {
      throw new Error(`No local header for ${name}`);
    }

    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + compressedSize);

    if (method === STORED) files.set(name, data);
    else if (method === DEFLATED) files.set(name, new Uint8Array(inflateRawSync(data)));
    else throw new Error(`${name} is compressed by method ${method}`);

    entry += 46 + nameLength + extraLength + commentLength;
  }

  return files;
}

/** One file of the zip `bytes` as UTF-8 text, such as a `.docx`'s `word/document.xml`. */
export function unzipText(bytes: Uint8Array, name: string): string {
  const file = unzip(bytes).get(name);

  if (!file) throw new Error(`No ${name} in the zip`);

  return new TextDecoder().decode(file);
}
