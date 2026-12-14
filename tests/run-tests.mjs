import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

// Minimal DOMParser polyfill check or browser-compatible XML parser test
import { extractFb2FilesFromZip } from '../js/zip-reader.js';
import { decodeFb2Bytes, matchBookSlot, parseFb2XmlString } from '../js/fb2-parser.js';
import { serializeProgressPayload, parseProgressPayload, DEFAULT_PREFS } from '../js/storage.js';

const guide = JSON.parse(fs.readFileSync(path.resolve('data/guide.json'), 'utf8'));

function makeZip(entries) {
  // Build valid ZIP buffer with method 8 (deflate-raw) & UTF-8 flag
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, content } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compressed = zlib.deflateRawSync(rawBuf);

    // CRC32
    let crc = 0xffffffff;
    for (let i = 0; i < rawBuf.length; i++) {
      crc ^= rawBuf[i];
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    crc = (crc ^ 0xffffffff) >>> 0;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8
    lh.writeUInt16LE(8, 8); // deflate
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(rawBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, compressed);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(compressed.length, 20);
    ch.writeUInt32LE(rawBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, centralBuf, eocd]));
}

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`PASS: ${name}`);
  passed++;
}

await test('matchBookSlot maps all 12 exact user filenames to canonical order', () => {
  const expected = [
    ['1. Последнее желание.fb2', 'last-wish', 1],
    ['3. Меч предназначения.fb2', 'sword-of-destiny', 2],
    ['4. Кровь эльфов.fb2', 'blood-of-elves', 3],
    ['5. Час Презрения.fb2', 'time-of-contempt', 4],
    ['6. Крещение огнем.fb2', 'baptism-of-fire', 5],
    ['7. Башня Ласточки.fb2', 'tower-of-the-swallow', 6],
    ['8. Владычица Озера.fb2', 'lady-of-the-lake', 7],
    ['2. Сезон гроз.fb2', 'season-of-storms', 8],
    ['Перекресток воронов.fb2', 'crossroads-of-ravens', 9],
    ['Дорога без возврата (сборник).fb2', 'road-with-no-return', 10],
    ['Бестиарий. Создания света, мрака, полумрака и тьмы.fb2', 'bestiary-book', 11],
    ['Карты мира Ведьмака.fb2', 'maps-book', 12],
  ];
  for (const [fname, id, order] of expected) {
    const matched = matchBookSlot(fname, '', guide.books);
    assert.equal(matched?.id, id, `Failed for ${fname}`);
    assert.equal(matched?.order, order, `Wrong order for ${fname}`);
  }
});

await test('decodeFb2Bytes handles UTF-8 and Windows-1251 Russian XML declarations', () => {
  const utf8Str = '<?xml version="1.0" encoding="utf-8"?><FictionBook><book-title>Последнее желание</book-title></FictionBook>';
  assert.match(decodeFb2Bytes(new TextEncoder().encode(utf8Str)), /Последнее желание/);

  // Windows-1251 bytes for "Геральт" = C3 E5 F0 E0 EB FC F2
  const header = Buffer.from('<?xml version="1.0" encoding="windows-1251"?><p>', 'ascii');
  const word = Buffer.from([0xc3, 0xe5, 0xf0, 0xe0, 0xeb, 0xfc, 0xf2]);
  const footer = Buffer.from('</p>', 'ascii');
  const win1251Bytes = new Uint8Array(Buffer.concat([header, word, footer]));
  assert.match(decodeFb2Bytes(win1251Bytes), /Геральт/);
});

await test('parseFb2XmlString extracts chapters, footnotes, poems, and binaries', () => {
  const sampleXml = `<?xml version="1.0" encoding="utf-8"?>
  <FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
    <description>
      <title-info>
        <author><first-name>Анджей</first-name><last-name>Сапковский</last-name></author>
        <book-title>Последнее желание</book-title>
      </title-info>
    </description>
    <body>
      <section>
        <title><p>Глас рассудка I</p></title>
        <epigraph><p>Ночь была тиха.</p></epigraph>
        <p>Геральт вошёл в зал<a l:href="#n1" type="note">[1]</a> и остановился.</p>
        <image l:href="#img1"/>
        <poem><stanza><v>Белый волк идёт по следу</v></stanza></poem>
      </section>
      <section>
        <title><p>Ведьмак</p></title>
        <p>Позже говорили, что человек этот пришёл с севера.</p>
      </section>
    </body>
    <body name="notes">
      <section id="n1"><title><p>1</p></title><p>Зал храма Мелитэле в Элландере.</p></section>
    </body>
    <binary id="img1" content-type="image/png">iVBORw0KGgo=</binary>
  </FictionBook>`;

  const parsed = parseFb2XmlString(sampleXml);
  assert.equal(parsed.title, 'Последнее желание');
  assert.equal(parsed.author, 'Анджей Сапковский');
  assert.equal(parsed.chapters.length, 2);
  assert.equal(parsed.chapters[0].title, 'Глас рассудка I');
  assert.match(parsed.chapters[0].html, /data-note-id="n1"/);
  assert.match(parsed.chapters[0].html, /data-fb2-img="img1"/);
  assert.equal(parsed.notes.n1, 'Зал храма Мелитэле в Элландере.');
  assert.equal(parsed.binaries.img1.mime, 'image/png');
  assert.equal(parsed.binaries.img1.base64, 'iVBORw0KGgo=');
});

await test('extractFb2FilesFromZip unpacks nested deflated FB2 files with Cyrillic names', async () => {
  const zipBytes = makeZip([
    { name: 'Ведьмак/1. Последнее желание.fb2', content: '<FictionBook>ok1</FictionBook>' },
    { name: 'Ведьмак/readme.txt', content: 'ignore me' },
    { name: '2. Сезон гроз.fb2', content: '<FictionBook>ok2</FictionBook>' },
  ]);
  const extracted = await extractFb2FilesFromZip(zipBytes);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].name, '1. Последнее желание.fb2');
  assert.equal(new TextDecoder().decode(extracted[0].bytes), '<FictionBook>ok1</FictionBook>');
  assert.equal(extracted[1].name, '2. Сезон гроз.fb2');
});

await test('progress JSON export/import round-trips cleanly and rejects invalid payloads', () => {
  const state = {
    prefs: { ...DEFAULT_PREFS, fontSize: 24, fontFamily: 'pt-serif', theme: 'eink' },
    spoilerLevel: 3,
    progress: { 'last-wish': { chapterIndex: 2, scrollRatio: 0.45, updatedAt: 1700000000000 } },
    completedBooks: ['last-wish', 'sword-of-destiny'],
    bookmarks: [{ id: 'bm1', bookId: 'blood-of-elves', chapterIndex: 1, label: 'Каэр Морхен', scrollRatio: 0.2 }],
  };
  const json = serializeProgressPayload(state);
  const restored = parseProgressPayload(json);
  assert.equal(restored.prefs.fontSize, 24);
  assert.equal(restored.prefs.fontFamily, 'pt-serif');
  assert.equal(restored.spoilerLevel, 3);
  assert.deepEqual(restored.completedBooks, ['last-wish', 'sword-of-destiny']);
  assert.equal(restored.progress['last-wish'].chapterIndex, 2);
  assert.throws(() => parseProgressPayload('{"broken":true}'), /Неверный формат/);
});

console.log(`\nALL ${passed} TESTS PASSED`);
