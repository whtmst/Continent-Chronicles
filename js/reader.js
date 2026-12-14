/**
 * Full-screen E-Ink Book Reader controller.
 * Lazy-renders single chapters, hydrates FB2 images from IndexedDB,
 * manages themes, 5 local fonts, footnotes, TOC, bookmarks, and auto-saved scroll position.
 */

import { getStoredBook, getBookBinary, saveAppState } from './storage.js';

export function createReaderController({ getState, onStateChanged, onNotify }) {
  const overlay = document.getElementById('readerOverlay');
  const scrollBox = document.getElementById('readerScroll');
  const bookTitleEl = document.getElementById('readerBookTitle');
  const chapterSubEl = document.getElementById('readerChapterTitle');
  const chapterHeadingEl = document.getElementById('readerChapterHeading');
  const contentEl = document.getElementById('readerContent');
  const progressLabelEl = document.getElementById('readerProgressLabel');
  const percentLabelEl = document.getElementById('readerPercentLabel');

  const prevBtn = document.getElementById('prevChapterBtn');
  const nextBtn = document.getElementById('nextChapterBtn');
  const settingsSheet = document.getElementById('readerSettingsSheet');
  const tocSheet = document.getElementById('readerTocSheet');
  const noteSheet = document.getElementById('readerNoteSheet');
  const noteBodyEl = document.getElementById('readerNoteBody');
  const tocListEl = document.getElementById('readerTocList');
  const bookmarksWrap = document.getElementById('readerBookmarksWrap');
  const bookmarksListEl = document.getElementById('readerBookmarksList');
  const toggleDoneBtn = document.getElementById('toggleBookDoneBtn');

  let currentBook = null;
  let currentChapterIndex = 0;
  let scrollSaveTimer = null;

  function applyPrefs() {
    const { prefs } = getState();
    overlay.dataset.theme = prefs.theme;
    overlay.dataset.font = prefs.fontFamily;
    overlay.style.setProperty('--reader-size', `${prefs.fontSize}px`);
    overlay.style.setProperty('--reader-leading', String(prefs.lineHeight));

    document.getElementById('fontSizeReadout').textContent = `${prefs.fontSize} px`;
    settingsSheet.querySelectorAll('[data-theme-opt]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.themeOpt === prefs.theme);
    });
    settingsSheet.querySelectorAll('[data-font-opt]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.fontOpt === prefs.fontFamily);
    });
    settingsSheet.querySelectorAll('[data-lh-opt]').forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.lhOpt) === prefs.lineHeight);
    });
  }

  function updateDoneButton() {
    if (!currentBook) return;
    const isDone = getState().completedBooks.includes(currentBook.id);
    toggleDoneBtn.textContent = isDone ? 'Книга отмечена прочитанной (снять)' : 'Отметить книгу прочитанной';
    toggleDoneBtn.classList.toggle('is-active', isDone);
  }

  function saveCurrentPosition() {
    if (!currentBook) return;
    const maxScroll = Math.max(1, scrollBox.scrollHeight - scrollBox.clientHeight);
    const ratio = Math.min(1, Math.max(0, scrollBox.scrollTop / maxScroll));
    const state = getState();
    state.progress[currentBook.id] = {
      chapterIndex: currentChapterIndex,
      scrollRatio: Number(ratio.toFixed(4)),
      updatedAt: Date.now(),
    };
    saveAppState(state);
    updateFooterProgress(ratio);
  }

  function updateFooterProgress(ratio = 0) {
    if (!currentBook) return;
    const total = currentBook.chapters.length;
    progressLabelEl.textContent = `Глава ${currentChapterIndex + 1} из ${total}`;
    const overall = total > 0 ? Math.min(100, Math.round(((currentChapterIndex + ratio) / total) * 100)) : 0;
    percentLabelEl.textContent = `${overall}%`;
  }

  async function hydrateChapterImages(bookId) {
    const imgs = contentEl.querySelectorAll('img[data-fb2-img]');
    for (const img of imgs) {
      const binId = img.dataset.fb2Img;
      if (!binId) continue;
      const record = await getBookBinary(bookId, binId);
      if (record && record.base64) {
        img.src = `data:${record.mime || 'image/jpeg'};base64,${record.base64}`;
      } else {
        img.closest('figure')?.remove();
      }
    }
  }

  async function renderChapter(chapterIndex, targetScrollRatio = 0) {
    if (!currentBook || !currentBook.chapters.length) return;
    currentChapterIndex = Math.max(0, Math.min(currentBook.chapters.length - 1, chapterIndex));
    const ch = currentBook.chapters[currentChapterIndex];

    bookTitleEl.textContent = currentBook.title;
    chapterSubEl.textContent = ch.title;
    chapterHeadingEl.textContent = ch.title;
    contentEl.innerHTML = ch.html;

    prevBtn.disabled = currentChapterIndex === 0;
    nextBtn.disabled = currentChapterIndex >= currentBook.chapters.length - 1;
    prevBtn.style.opacity = prevBtn.disabled ? '0.45' : '1';
    nextBtn.style.opacity = nextBtn.disabled ? '0.45' : '1';

    await hydrateChapterImages(currentBook.id);

    requestAnimationFrame(() => {
      const maxScroll = Math.max(0, scrollBox.scrollHeight - scrollBox.clientHeight);
      scrollBox.scrollTop = Math.round(maxScroll * targetScrollRatio);
      saveCurrentPosition();
    });
  }

  function renderTocAndBookmarks() {
    if (!currentBook) return;
    const state = getState();
    const bookBookmarks = state.bookmarks.filter((b) => b.bookId === currentBook.id);

    if (bookBookmarks.length > 0) {
      bookmarksWrap.hidden = false;
      bookmarksListEl.innerHTML = bookBookmarks
        .map(
          (bm) => `
          <li>
            <button type="button" class="toc-item-btn" data-jump-bm="${bm.id}">
              ${bm.label}
            </button>
          </li>`
        )
        .join('');
      bookmarksListEl.querySelectorAll('[data-jump-bm]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const bm = bookBookmarks.find((x) => x.id === btn.dataset.jumpBm);
          if (bm) {
            tocSheet.hidden = true;
            renderChapter(bm.chapterIndex, bm.scrollRatio || 0);
          }
        });
      });
    } else {
      bookmarksWrap.hidden = true;
    }

    tocListEl.innerHTML = currentBook.chapters
      .map(
        (ch, idx) => `
        <li>
          <button type="button" class="toc-item-btn ${idx === currentChapterIndex ? 'is-active' : ''}" data-ch-idx="${idx}">
            ${idx + 1}. ${ch.title}
          </button>
        </li>`
      )
      .join('');

    tocListEl.querySelectorAll('[data-ch-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tocSheet.hidden = true;
        renderChapter(Number(btn.dataset.chIdx), 0);
      });
    });
  }

  async function openBook(bookId) {
    const book = await getStoredBook(bookId);
    if (!book || !book.chapters || book.chapters.length === 0) {
      onNotify('Книга ещё не загружена. Выберите файл FB2 в разделе «Библиотека».');
      return false;
    }
    currentBook = book;
    applyPrefs();
    updateDoneButton();

    const state = getState();
    const saved = state.progress[bookId];
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    await renderChapter(saved?.chapterIndex || 0, saved?.scrollRatio || 0);
    return true;
  }

  function closeReader() {
    saveCurrentPosition();
    settingsSheet.hidden = true;
    tocSheet.hidden = true;
    noteSheet.hidden = true;
    overlay.hidden = true;
    document.body.style.overflow = '';
    onStateChanged();
  }

  // Event wiring
  document.getElementById('readerCloseBtn').addEventListener('click', closeReader);
  document.getElementById('readerSettingsBtn').addEventListener('click', () => {
    applyPrefs();
    updateDoneButton();
    settingsSheet.hidden = false;
  });
  document.getElementById('closeSettingsSheet').addEventListener('click', () => {
    settingsSheet.hidden = true;
  });
  settingsSheet.addEventListener('click', (e) => {
    if (e.target === settingsSheet) settingsSheet.hidden = true;
  });

  document.getElementById('readerTocBtn').addEventListener('click', () => {
    renderTocAndBookmarks();
    tocSheet.hidden = false;
  });
  document.getElementById('closeTocSheet').addEventListener('click', () => {
    tocSheet.hidden = true;
  });
  tocSheet.addEventListener('click', (e) => {
    if (e.target === tocSheet) tocSheet.hidden = true;
  });

  document.getElementById('closeNoteSheet').addEventListener('click', () => {
    noteSheet.hidden = true;
  });
  noteSheet.addEventListener('click', (e) => {
    if (e.target === noteSheet) noteSheet.hidden = true;
  });

  // Footnote taps inside book text
  contentEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.fb2-note-ref');
    if (!btn || !currentBook) return;
    const noteId = btn.dataset.noteId;
    const text = currentBook.notes?.[noteId];
    noteBodyEl.textContent = text || 'Текст примечания не найден в файле книги.';
    noteSheet.hidden = false;
  });

  // Bookmark button
  document.getElementById('readerBookmarkBtn').addEventListener('click', () => {
    if (!currentBook) return;
    const state = getState();
    const maxScroll = Math.max(1, scrollBox.scrollHeight - scrollBox.clientHeight);
    const ratio = Math.min(1, Math.max(0, scrollBox.scrollTop / maxScroll));
    const chTitle = currentBook.chapters[currentChapterIndex]?.title || `Глава ${currentChapterIndex + 1}`;
    state.bookmarks.unshift({
      id: `bm_${Date.now()}`,
      bookId: currentBook.id,
      chapterIndex: currentChapterIndex,
      scrollRatio: Number(ratio.toFixed(4)),
      label: `${chTitle} (${Math.round(ratio * 100)}%)`,
      createdAt: Date.now(),
    });
    saveAppState(state);
    onNotify('Закладка сохранена в оглавлении книги.');
  });

  // Chapter navigation
  prevBtn.addEventListener('click', () => renderChapter(currentChapterIndex - 1, 0));
  nextBtn.addEventListener('click', () => renderChapter(currentChapterIndex + 1, 0));

  // Debounced scroll persistence
  scrollBox.addEventListener(
    'scroll',
    () => {
      clearTimeout(scrollSaveTimer);
      scrollSaveTimer = setTimeout(saveCurrentPosition, 220);
    },
    { passive: true }
  );

  // Settings controls
  settingsSheet.querySelectorAll('[data-theme-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const state = getState();
      state.prefs.theme = btn.dataset.themeOpt;
      saveAppState(state);
      applyPrefs();
    });
  });

  settingsSheet.querySelectorAll('[data-font-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const state = getState();
      state.prefs.fontFamily = btn.dataset.fontOpt;
      saveAppState(state);
      applyPrefs();
    });
  });

  document.getElementById('fontSmallerBtn').addEventListener('click', () => {
    const state = getState();
    state.prefs.fontSize = Math.max(16, state.prefs.fontSize - 2);
    saveAppState(state);
    applyPrefs();
  });

  document.getElementById('fontLargerBtn').addEventListener('click', () => {
    const state = getState();
    state.prefs.fontSize = Math.min(30, state.prefs.fontSize + 2);
    saveAppState(state);
    applyPrefs();
  });

  settingsSheet.querySelectorAll('[data-lh-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const state = getState();
      state.prefs.lineHeight = Number(btn.dataset.lhOpt);
      saveAppState(state);
      applyPrefs();
    });
  });

  toggleDoneBtn.addEventListener('click', () => {
    if (!currentBook) return;
    const state = getState();
    const idx = state.completedBooks.indexOf(currentBook.id);
    if (idx >= 0) {
      state.completedBooks.splice(idx, 1);
      onNotify('Отметка о прочтении снята.');
    } else {
      state.completedBooks.push(currentBook.id);
      if (currentBook.order >= 1 && currentBook.order <= 9 && state.spoilerLevel < currentBook.order) {
        state.spoilerLevel = currentBook.order;
        onNotify(`Книга прочитана. Защита от спойлеров обновлена до книги ${currentBook.order}.`);
      } else {
        onNotify('Книга отмечена как прочитанная.');
      }
    }
    saveAppState(state);
    updateDoneButton();
    onStateChanged();
  });

  return {
    openBook,
    closeReader,
    isOpen: () => !overlay.hidden,
    applyPrefs,
  };
}
