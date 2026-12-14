/**
 * Local storage (preferences, spoiler level, progress, bookmarks) + IndexedDB (FB2 books & binaries).
 * Includes safe JSON export/import for transferring progress between PC and phone.
 */

const STATE_KEY = 'continent_chronicles_state_v1';
const DB_NAME = 'ContinentChroniclesDB';
const DB_VERSION = 1;

export const DEFAULT_PREFS = {
  theme: 'eink',          // 'eink' | 'light' | 'sepia' | 'night'
  fontFamily: 'literata', // 'literata' | 'pt-serif' | 'merriweather' | 'lora' | 'pt-sans'
  fontSize: 20,           // 16..30 px
  lineHeight: 1.65,       // 1.4..2.0
  readingMode: 'paged',   // 'paged' | 'scroll'
};

export function createDefaultState() {
  return {
    version: 1,
    prefs: { ...DEFAULT_PREFS },
    spoilerLevel: 0,
    progress: {},       // { [bookId]: { chapterIndex, scrollRatio, updatedAt } }
    completedBooks: [], // string[]
    bookmarks: [],      // Array<{ id, bookId, chapterIndex, scrollRatio, label, createdAt }>
  };
}

export function loadAppState() {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    return mergeValidState(parsed);
  } catch {
    return createDefaultState();
  }
}

export function saveAppState(state) {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // Storage quota or private mode fallback
  }
}

function mergeValidState(data) {
  const base = createDefaultState();
  if (!data || typeof data !== 'object') return base;
  const p = data.prefs || {};
  const validThemes = new Set(['eink', 'light', 'sepia', 'night']);
  const validFonts = new Set(['literata', 'pt-serif', 'merriweather', 'lora', 'pt-sans']);
  const validModes = new Set(['paged', 'scroll']);

  base.prefs = {
    theme: validThemes.has(p.theme) ? p.theme : DEFAULT_PREFS.theme,
    fontFamily: validFonts.has(p.fontFamily) ? p.fontFamily : DEFAULT_PREFS.fontFamily,
    fontSize: typeof p.fontSize === 'number' ? Math.min(30, Math.max(15, Math.round(p.fontSize))) : DEFAULT_PREFS.fontSize,
    lineHeight: typeof p.lineHeight === 'number' ? Math.min(2.0, Math.max(1.35, Number(p.lineHeight.toFixed(2)))) : DEFAULT_PREFS.lineHeight,
    readingMode: validModes.has(p.readingMode) ? p.readingMode : DEFAULT_PREFS.readingMode,
  };
  base.spoilerLevel =
    typeof data.spoilerLevel === 'number'
      ? Math.min(9, Math.max(0, Math.round(data.spoilerLevel)))
      : 0;
  base.progress = data.progress && typeof data.progress === 'object' ? { ...data.progress } : {};
  base.completedBooks = Array.isArray(data.completedBooks)
    ? [...new Set(data.completedBooks.filter((x) => typeof x === 'string'))]
    : [];
  base.bookmarks = Array.isArray(data.bookmarks)
    ? data.bookmarks.filter((b) => b && typeof b.bookId === 'string' && typeof b.chapterIndex === 'number')
    : [];
  return base;
}

export function serializeProgressPayload(state) {
  const payload = {
    app: 'continent-chronicles',
    version: 1,
    exportedAt: new Date().toISOString(),
    prefs: state.prefs,
    spoilerLevel: state.spoilerLevel,
    progress: state.progress,
    completedBooks: state.completedBooks,
    bookmarks: state.bookmarks,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseProgressPayload(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Неверный формат файла: не удалось прочитать JSON');
  }
  if (!parsed || parsed.app !== 'continent-chronicles' || typeof parsed.progress !== 'object') {
    throw new Error('Неверный формат файла прогресса «Хроник Континента»');
  }
  return mergeValidState(parsed);
}

// --- IndexedDB for imported FB2 books & embedded binaries ---

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('binaries')) {
        db.createObjectStore('binaries', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Best-effort only
  }
}

export async function saveBookToDb(bookRecord, binariesMap) {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['books', 'binaries'], 'readwrite');
    tx.objectStore('books').put(bookRecord);
    const binStore = tx.objectStore('binaries');
    for (const [binId, binVal] of Object.entries(binariesMap || {})) {
      binStore.put({
        key: `${bookRecord.id}::${binId}`,
        bookId: bookRecord.id,
        binId,
        mime: binVal.mime,
        base64: binVal.base64,
      });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listStoredBooksMeta() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('books', 'readonly');
    const req = tx.objectStore('books').getAll();
    req.onsuccess = () => {
      const list = (req.result || []).map((b) => ({
        id: b.id,
        order: b.order,
        title: b.title,
        author: b.author,
        fileName: b.fileName,
        chapterCount: (b.chapters || []).length,
        imageCount: (b.binaryOrder || []).length,
        importedAt: b.importedAt,
      }));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getStoredBook(bookId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('books', 'readonly');
    const req = tx.objectStore('books').get(bookId);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function getBookBinary(bookId, binId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('binaries', 'readonly');
    const req = tx.objectStore('binaries').get(`${bookId}::${binId}`);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function getAllBookBinaries(bookId) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('binaries', 'readonly');
    const req = tx.objectStore('binaries').getAll();
    req.onsuccess = () => {
      resolve((req.result || []).filter((item) => item.bookId === bookId));
    };
    req.onerror = () => reject(req.error);
  });
}

export async function clearStoredBooks() {
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['books', 'binaries'], 'readwrite');
    tx.objectStore('books').clear();
    tx.objectStore('binaries').clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
