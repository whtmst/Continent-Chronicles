/**
 * Continent Chronicles — Main Application Entry Point
 * Coordinates Guide rendering, FB2/ZIP import into IndexedDB,
 * E-Ink Reader, Interactive Map Viewer, JSON progress transfer, and PWA offline caching.
 */

import { extractFb2FilesFromZip } from './zip-reader.js';
import { decodeFb2Bytes, matchBookSlot, parseFb2XmlString } from './fb2-parser.js';
import {
  loadAppState,
  saveAppState,
  serializeProgressPayload,
  parseProgressPayload,
  requestPersistentStorage,
  saveBookToDb,
  listStoredBooksMeta,
  getAllBookBinaries,
  clearStoredBooks,
} from './storage.js';
import {
  renderSpoilerControls,
  renderHeroStatus,
  renderIntro,
  renderBooks,
  renderCharacters,
  renderBestiary,
  renderRealms,
  renderGlossary,
  renderLibraryChecklist,
} from './guide-view.js';
import { createReaderController } from './reader.js';

let guide = null;
let state = loadAppState();
let storedBooksMap = new Map();
let activeIntroId = 'what-is-continent';
let activeBestiaryCategory = 'Все';
let activeGlossaryGroup = 'Все';

// Map viewer state
let mapImages = [];
let mapIndex = 0;
let mapZoomPct = 100;

let toastTimer = null;
function notify(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3600);
}

const reader = createReaderController({
  getState: () => state,
  onStateChanged: () => renderAll(),
  onNotify: notify,
});

function openLibraryModal() {
  renderLibraryChecklist(guide, storedBooksMap);
  document.getElementById('libraryModal').hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeLibraryModal() {
  document.getElementById('libraryModal').hidden = true;
  if (!reader.isOpen() && document.getElementById('mapModal').hidden) {
    document.body.style.overflow = '';
  }
}

async function openMapsViewer() {
  const bins = await getAllBookBinaries('maps-book');
  if (!bins.length) {
    notify('Сначала загрузите файл «Карты мира Ведьмака.fb2».');
    openLibraryModal();
    return;
  }
  mapImages = bins;
  mapIndex = 0;
  mapZoomPct = 100;
  renderMapFrame();
  document.getElementById('mapModal').hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeMapModal() {
  document.getElementById('mapModal').hidden = true;
  if (!reader.isOpen() && document.getElementById('libraryModal').hidden) {
    document.body.style.overflow = '';
  }
}

function renderMapFrame() {
  const stage = document.getElementById('mapStage');
  const counter = document.getElementById('mapCounterText');
  const item = mapImages[mapIndex];
  if (!item) return;
  counter.textContent = `Карта ${mapIndex + 1} из ${mapImages.length} · ${mapZoomPct}%`;
  stage.innerHTML = `<img src="data:${item.mime || 'image/jpeg'};base64,${item.base64}" alt="Карта мира Ведьмака ${mapIndex + 1}" style="width:${mapZoomPct}%">`;
}

function handleSelectIntro(id) {
  activeIntroId = id;
  renderIntro(guide, activeIntroId, handleSelectIntro);
}

function renderAll() {
  if (!guide) return;
  renderSpoilerControls(guide, state);
  renderHeroStatus(guide, state, storedBooksMap, (id) => reader.openBook(id));
  renderIntro(guide, activeIntroId, handleSelectIntro);
  renderBooks(guide, state, storedBooksMap, {
    onOpenBook: (id) => reader.openBook(id),
    onOpenMaps: openMapsViewer,
    onOpenImport: openLibraryModal,
  });
  renderCharacters(guide, state);
  renderBestiary(guide, state, storedBooksMap, activeBestiaryCategory, {
    onSelectCategory: (cat) => {
      activeBestiaryCategory = cat;
      renderAll();
    },
    onOpenBook: (id) => reader.openBook(id),
    onOpenImport: openLibraryModal,
  });
  renderRealms(guide, state, storedBooksMap, {
    onOpenMaps: openMapsViewer,
    onOpenImport: openLibraryModal,
  });
  renderGlossary(guide, state, activeGlossaryGroup, (grp) => {
    activeGlossaryGroup = grp;
    renderAll();
  });
  if (!document.getElementById('libraryModal').hidden) {
    renderLibraryChecklist(guide, storedBooksMap);
  }
}

async function refreshStoredBooks() {
  const metas = await listStoredBooksMeta();
  storedBooksMap = new Map(metas.map((m) => [m.id, m]));
}

async function handleImportFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;

  const logEl = document.getElementById('importLog');
  logEl.hidden = false;
  logEl.textContent = 'Разбираю выбранные файлы, подождите немного...';

  await requestPersistentStorage();

  const fb2Queue = [];
  for (const file of files) {
    const lower = file.name.toLowerCase();
    const buf = new Uint8Array(await file.arrayBuffer());
    if (lower.endsWith('.zip')) {
      try {
        const extracted = await extractFb2FilesFromZip(buf);
        fb2Queue.push(...extracted);
      } catch (err) {
        logEl.textContent = `Ошибка чтения архива ${file.name}: ${err.message}`;
        return;
      }
    } else if (lower.endsWith('.fb2')) {
      fb2Queue.push({ name: file.name, bytes: buf });
    }
  }

  if (!fb2Queue.length) {
    logEl.textContent = 'Среди выбранных файлов не найдено ни одного FB2.';
    return;
  }

  let imported = 0;
  const matchedNames = [];
  for (const item of fb2Queue) {
    logEl.textContent = `Обрабатываю (${imported + 1}/${fb2Queue.length}): ${item.name}...`;
    const xmlStr = decodeFb2Bytes(item.bytes);
    const parsed = parseFb2XmlString(xmlStr);
    const matched = matchBookSlot(item.name, parsed.title, guide.books);

    const bookId = matched ? matched.id : `custom-${Date.now()}-${imported}`;
    const bookOrder = matched ? matched.order : 99;
    const bookTitle = matched ? matched.title : parsed.title || item.name.replace(/\.fb2$/i, '');

    const bookRecord = {
      id: bookId,
      order: bookOrder,
      title: bookTitle,
      author: parsed.author || 'Анджей Сапковский',
      fileName: item.name,
      coverId: parsed.coverId || '',
      chapters: parsed.chapters,
      notes: parsed.notes,
      binaryOrder: parsed.binaryOrder,
      importedAt: Date.now(),
    };

    await saveBookToDb(bookRecord, parsed.binaries);
    imported++;
    matchedNames.push(bookTitle);
  }

  await refreshStoredBooks();
  renderAll();
  logEl.textContent = `Готово! Загружено и разложено по порядку книг: ${imported} (${matchedNames.slice(0, 4).join(', ')}${matchedNames.length > 4 ? ' и другие' : ''}).`;
  notify(`Загружено книг: ${imported}`);
}

function handleExportProgress() {
  const json = serializeProgressPayload(state);
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = `continent-progress-${dateStr}.json`;
  if (window.AndroidBridge && typeof window.AndroidBridge.saveJsonFile === 'function') {
    window.AndroidBridge.saveJsonFile(filename, json);
    notify('Выберите, куда отправить или сохранить файл прогресса.');
    return;
  }
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  notify('Файл прогресса сохранён. Отправьте его на второе устройство.');
}

async function handleImportProgress(file) {
  if (!file) return;
  try {
    const text = await file.text();
    state = parseProgressPayload(text);
    saveAppState(state);
    reader.applyPrefs();
    renderAll();
    notify('Прогресс, закладки и настройки чтения успешно перенесены.');
  } catch (err) {
    notify(err.message || 'Не удалось прочитать файл прогресса.');
  }
}

function setupNavigationHighlight() {
  const sections = ['intro', 'books', 'characters', 'bestiary', 'realms', 'glossary'];
  const mobileLinks = document.querySelectorAll('.mobile-nav-btn[data-nav-target]');
  const desktopLinks = document.querySelectorAll('.desktop-nav .nav-link');

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const id = entry.target.id;
        desktopLinks.forEach((l) => l.classList.toggle('is-active', l.getAttribute('href') === `#${id}`));
        const mobileTarget = id === 'realms' || id === 'glossary' ? 'bestiary' : id;
        mobileLinks.forEach((l) => l.classList.toggle('is-active', l.dataset.navTarget === mobileTarget));
      }
    },
    { rootMargin: '-30% 0px -60% 0px' }
  );

  for (const id of sections) {
    const el = document.getElementById(id);
    if (el) observer.observe(el);
  }
}

function bindEvents() {
  const spoilerSelect = document.getElementById('spoilerSelect');
  spoilerSelect.addEventListener('change', () => {
    state.spoilerLevel = Number(spoilerSelect.value);
    saveAppState(state);
    renderAll();
  });

  document.getElementById('spoilerPrevBtn').addEventListener('click', () => {
    state.spoilerLevel = Math.max(0, state.spoilerLevel - 1);
    saveAppState(state);
    renderAll();
  });

  document.getElementById('spoilerNextBtn').addEventListener('click', () => {
    state.spoilerLevel = Math.min(9, state.spoilerLevel + 1);
    saveAppState(state);
    renderAll();
  });

  // Modals
  document.getElementById('openLibraryBtn').addEventListener('click', openLibraryModal);
  document.getElementById('heroImportBtn').addEventListener('click', openLibraryModal);
  document.getElementById('booksImportBtn').addEventListener('click', openLibraryModal);
  document.getElementById('booksTransferBtn').addEventListener('click', openLibraryModal);
  document.getElementById('mobileLibraryBtn').addEventListener('click', openLibraryModal);
  document.getElementById('closeLibraryModal').addEventListener('click', closeLibraryModal);
  document.getElementById('libraryModal').addEventListener('click', (e) => {
    if (e.target.id === 'libraryModal') closeLibraryModal();
  });

  // File & Progress buttons
  document.getElementById('bookFileInput').addEventListener('change', async (e) => {
    await handleImportFiles(e.target.files);
    e.target.value = '';
  });

  document.getElementById('clearBooksBtn').addEventListener('click', async () => {
    if (!confirm('Удалить загруженные файлы книг из памяти этого браузера? Прогресс чтения сохранится.')) return;
    await clearStoredBooks();
    await refreshStoredBooks();
    renderAll();
    document.getElementById('importLog').hidden = true;
    notify('Файлы книг удалены с устройства.');
  });

  document.getElementById('exportProgressBtn').addEventListener('click', handleExportProgress);
  document.getElementById('importProgressInput').addEventListener('change', async (e) => {
    await handleImportProgress(e.target.files?.[0]);
    e.target.value = '';
  });

  // Map Viewer controls
  document.getElementById('closeMapModal').addEventListener('click', closeMapModal);
  document.getElementById('mapModal').addEventListener('click', (e) => {
    if (e.target.id === 'mapModal') closeMapModal();
  });
  document.getElementById('mapPrevBtn').addEventListener('click', () => {
    if (!mapImages.length) return;
    mapIndex = (mapIndex - 1 + mapImages.length) % mapImages.length;
    mapZoomPct = 100;
    renderMapFrame();
  });
  document.getElementById('mapNextBtn').addEventListener('click', () => {
    if (!mapImages.length) return;
    mapIndex = (mapIndex + 1) % mapImages.length;
    mapZoomPct = 100;
    renderMapFrame();
  });
  document.getElementById('mapZoomInBtn').addEventListener('click', () => {
    mapZoomPct = Math.min(280, mapZoomPct + 30);
    renderMapFrame();
  });
  document.getElementById('mapZoomOutBtn').addEventListener('click', () => {
    mapZoomPct = Math.max(70, mapZoomPct - 30);
    renderMapFrame();
  });
  document.getElementById('mapZoomResetBtn').addEventListener('click', () => {
    mapZoomPct = 100;
    renderMapFrame();
  });

  // Close topmost overlay (Escape on PC & hardware/gesture Back on Android APK)
  function closeTopOverlay() {
    const noteSheet = document.getElementById('readerNoteSheet');
    const tocSheet = document.getElementById('readerTocSheet');
    const settingsSheet = document.getElementById('readerSettingsSheet');
    if (noteSheet && !noteSheet.hidden) { noteSheet.hidden = true; return true; }
    if (tocSheet && !tocSheet.hidden) { tocSheet.hidden = true; return true; }
    if (settingsSheet && !settingsSheet.hidden) { settingsSheet.hidden = true; return true; }
    if (!document.getElementById('mapModal').hidden) { closeMapModal(); return true; }
    if (!document.getElementById('libraryModal').hidden) { closeLibraryModal(); return true; }
    if (reader.isOpen()) { reader.closeReader(); return true; }
    return false;
  }

  window.handleAndroidBack = () => closeTopOverlay();

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeTopOverlay();
  });
}

async function init() {
  const res = await fetch('./data/guide.json');
  guide = await res.json();
  await refreshStoredBooks();
  bindEvents();
  setupNavigationHighlight();
  renderAll();

  const isBundledApk = location.hostname === 'appassets.androidplatform.net';
  if ('serviceWorker' in navigator && !isBundledApk) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }

  let deferredInstallPrompt = null;
  const installBtn = document.getElementById('installPwaBtn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (installBtn) installBtn.hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    if (installBtn) installBtn.hidden = true;
    notify('Приложение «Хроники Континента» установлено на экран.');
  });
  if (installBtn) {
    installBtn.addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      installBtn.hidden = true;
    });
  }
}

init();
