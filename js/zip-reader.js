/**
 * Zero-dependency ZIP extractor for .fb2 archives.
 * Supports method 0 (store) and method 8 (deflate) via native DecompressionStream,
 * plus UTF-8 and CP866 (Windows Cyrillic) filename decoding.
 */

const CP866_HIGH =
  'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмноп░▒▓│┤╡╢╖╕╣║╗╝╜╛┐' +
  '└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀рстуфхцчшщъыьэюяЁёЄєЇїЎў°∙·√№¤■\u00a0';

function decodeZipName(bytes, isUtf8) {
  if (isUtf8) {
    return new TextDecoder('utf-8').decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      out += b < 0x80 ? String.fromCharCode(b) : CP866_HIGH[b - 0x80] || '?';
    }
    return out;
  }
}

async function inflateRawBytes(compressed) {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(compressed);
      writer.close();
      const reader = ds.readable.getReader();
      const chunks = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.byteLength;
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        out.set(c, offset);
        offset += c.byteLength;
      }
      return out;
    } catch {
      // Fall through to Node zlib fallback (Node 18 lacks deflate-raw in Web Streams)
    }
  }
  const { inflateRawSync } = await import('node:zlib');
  return new Uint8Array(inflateRawSync(compressed));
}

function findEocd(view) {
  const minOffset = Math.max(0, view.byteLength - 65557);
  for (let pos = view.byteLength - 22; pos >= minOffset; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      return pos;
    }
  }
  return -1;
}

/**
 * Extracts all .fb2 files from a ZIP archive Uint8Array or ArrayBuffer.
 * @param {Uint8Array|ArrayBuffer} input
 * @returns {Promise<Array<{name: string, path: string, bytes: Uint8Array}>>}
 */
export async function extractFb2FilesFromZip(input) {
  const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const eocdPos = findEocd(view);
  if (eocdPos < 0) {
    throw new Error('Файл не является корректным ZIP-архивом');
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  let cdPos = view.getUint32(eocdPos + 16, true);
  const results = [];

  for (let i = 0; i < totalEntries; i++) {
    if (cdPos + 46 > buf.byteLength || view.getUint32(cdPos, true) !== 0x02014b50) {
      break;
    }
    const flags = view.getUint16(cdPos + 8, true);
    const method = view.getUint16(cdPos + 10, true);
    const compSize = view.getUint32(cdPos + 20, true);
    const nameLen = view.getUint16(cdPos + 28, true);
    const extraLen = view.getUint16(cdPos + 30, true);
    const commentLen = view.getUint16(cdPos + 32, true);
    const localOffset = view.getUint32(cdPos + 42, true);

    const nameBytes = buf.subarray(cdPos + 46, cdPos + 46 + nameLen);
    const fullPath = decodeZipName(nameBytes, (flags & 0x0800) !== 0);
    cdPos += 46 + nameLen + extraLen + commentLen;

    if (fullPath.endsWith('/') || fullPath.includes('__MACOSX/')) continue;
    const baseName = fullPath.split(/[\\/]/).pop();
    if (!baseName || !baseName.toLowerCase().endsWith('.fb2')) continue;

    if (localOffset + 30 > buf.byteLength || view.getUint32(localOffset, true) !== 0x04034b50) {
      continue;
    }
    const lhNameLen = view.getUint16(localOffset + 26, true);
    const lhExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);

    let fileBytes;
    if (method === 0) {
      fileBytes = rawSlice.slice();
    } else if (method === 8) {
      fileBytes = await inflateRawBytes(rawSlice);
    } else {
      continue;
    }
    results.push({ name: baseName, path: fullPath, bytes: fileBytes });
  }

  return results;
}
