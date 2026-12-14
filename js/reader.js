/**
 * Full-screen E-Ink Book Reader controller.
 * Supports true swipe left/right paginated reading (Kindle/PocketBook style)
 * plus optional vertical scroll mode, lazy chapter rendering, IndexedDB images,
 * 5 local fonts, E-Ink paper theme, footnotes, TOC, bookmarks, and auto-saved position.
 */

import { getStoredBook, getBookBinary, saveAppState } from './storage.js';

const PAGE_GAP = 36;

export function createReaderController({ getState, onStateChanged, onNotify }) {
  const overlay = document.getElementById('readerOverlay');
  const scrollBox = document.getElementById('readerScroll');
  const stageEl = document.getElementById('readerPageStage');
  const pageEl = document.getElementById('readerPage');
  const bookTitleEl = document.getElementById('readerBookTitle');
  const chapterSubEl = document.getElementById('readerChapterTitle');
  const chapterHeadingEl = document.getElementById('readerChapterHeading');
  const contentEl = document.getElementById('readerContent');
  const progressLabelEl = document.getElementById('readerProgressLabel');
  const percentLabelEl = document.getElementById('readerPercentLabel');

  const prevBtn = document.getElementById('prevChapterBtn');
  const nextBtn = document.getElementById('nextChapterBtn');
  const footerPrevBtn = document.getElementById('readerFooterPrevBtn');
  const footerNextBtn = document.getElementById('readerFooterNextBtn');
  const settingsSheet = document.getElementById('readerSettingsSheet');
  const tocSheet = document.getElementById('readerTocSheet');
  const noteSheet = document.getElementById('readerNoteSheet');
  const noteBodyEl = document.getElementById('readerNoteBody');
  const tocListEl = document.getElementById('readerTocList');
  const bookmarkBtn = document.getElementById('readerBookmarkBtn');
  const bookmarksWrap = document.getElementById('readerBookmarksWrap');
  const bookmarksListEl = document.getElementById('readerBookmarksList');
  const clearBookmarksBtn = document.getElementById('clearBookBookmarksBtn');
  const toggleDoneBtn = document.getElementById('toggleBookDoneBtn');

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let currentBook = null;
  let currentChapterIndex = 0;
  let currentPageIndex = 0;
  let totalPages = 1;
  let pageStep = 356;
  let scrollSaveTimer = null;
  let resizeTimer = null;

  function isPagedMode() {
    return (getState().prefs.readingMode || 'paged') === 'paged';
  }

  function getCurrentRatio() {
    if (isPagedMode()) {
      return totalPages > 1 ? currentPageIndex / (totalPages - 1) : 0;
    }
    const maxScroll = Math.max(1, scrollBox.scrollHeight - scrollBox.clientHeight);
    return Math.min(1, Math.max(0, scrollBox.scrollTop / maxScroll));
  }

  function updateFooterNavButtons() {
    if (!currentBook) return;
    const atBookStart = currentChapterIndex === 0 && (!isPagedMode() || currentPageIndex === 0);
    const atBookEnd =
      currentChapterIndex >= currentBook.chapters.length - 1 &&
      (!isPagedMode() || currentPageIndex >= totalPages - 1);
    footerPrevBtn.disabled = atBookStart;
    footerNextBtn.disabled = atBookEnd;
  }

  function updateFooterProgress(ratio = getCurrentRatio()) {
    if (!currentBook) return;
    const totalCh = currentBook.chapters.length;
    if (isPagedMode()) {
      progressLabelEl.textContent = `Гл. ${currentChapterIndex + 1}/${totalCh} · Стр. ${currentPageIndex + 1} из ${totalPages}`;
    } else {
      progressLabelEl.textContent = `Глава ${currentChapterIndex + 1} из ${totalCh}`;
    }
    const overall = totalCh > 0 ? Math.min(100, Math.round(((currentChapterIndex + ratio) / totalCh) * 100)) : 0;
    percentLabelEl.textContent = `${overall}%`;
    updateFooterNavButtons();
    updateBookmarkButtonState();
  }

  function isBookmarkAtCurrentPosition(bm, ratio) {
    if (!currentBook || bm.bookId !== currentBook.id) return false;
    if (bm.chapterIndex !== currentChapterIndex) return false;
    if (isPagedMode()) {
      if (typeof bm.pageIndex === 'number' && bm.totalPages === totalPages) {
        return bm.pageIndex === currentPageIndex;
      }
      const tol = Math.max(0.015, 0.5 / Math.max(1, totalPages));
      return Math.abs((bm.scrollRatio || 0) - ratio) <= tol;
    }
    return Math.abs((bm.scrollRatio || 0) - ratio) <= 0.02;
  }

  function getMatchingCurrentBookmarks(state) {
    if (!currentBook) return [];
    const ratio = getCurrentRatio();
    return state.bookmarks.filter((bm) => isBookmarkAtCurrentPosition(bm, ratio));
  }

  function updateBookmarkButtonState() {
    if (!currentBook || !bookmarkBtn) return;
    const active = getMatchingCurrentBookmarks(getState()).length > 0;
    bookmarkBtn.classList.toggle('is-active', active);
    bookmarkBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    bookmarkBtn.setAttribute('aria-label', active ? 'Убрать закладку' : 'Поставить закладку');
  }

  function deleteBookmarkById(bmId) {
    const state = getState();
    const before = state.bookmarks.length;
    state.bookmarks = state.bookmarks.filter((b) => b.id !== bmId);
    if (state.bookmarks.length === before) return;
    saveAppState(state);
    updateBookmarkButtonState();
    if (!tocSheet.hidden) renderTocAndBookmarks();
    onNotify('Закладка удалена.');
  }

  function attachBookmarkSwipe(rowFg, bmId) {
    let startX = 0;
    let startY = 0;
    let startT = 0;
    let lastDx = 0;
    let dragging = false;
    let moved = false;

    rowFg.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        if (e.target.closest('.bm-del-btn')) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        startT = Date.now();
        lastDx = 0;
        dragging = false;
        moved = false;
      },
      { passive: true }
    );

    rowFg.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length !== 1) return;
        if (e.target.closest('.bm-del-btn')) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;

        if (!dragging) {
          if (dx < -8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
            dragging = true;
            moved = true;
            rowFg.classList.add('is-dragging');
          } else if (Math.abs(dy) > 10) {
            return;
          }
        }

        if (dragging) {
          e.preventDefault();
          lastDx = Math.min(0, Math.max(-180, dx));
          rowFg.style.transform = `translate3d(${Math.round(lastDx)}px, 0, 0)`;
        }
      },
      { passive: false }
    );

    rowFg.addEventListener(
      'touchend',
      () => {
        if (!dragging) return;
        dragging = false;
        rowFg.classList.remove('is-dragging');
        const elapsed = Date.now() - startT;
        const shouldDelete = lastDx < -72 || (elapsed < 260 && lastDx < -36);
        if (shouldDelete) {
          rowFg.classList.add('is-removing');
          setTimeout(() => deleteBookmarkById(bmId), 150);
        } else {
          rowFg.style.transform = 'translate3d(0, 0, 0)';
        }
      },
      { passive: true }
    );

    rowFg.addEventListener(
      'click',
      (e) => {
        if (moved) {
          e.preventDefault();
          e.stopPropagation();
          moved = false;
        }
      },
      true
    );
  }

  function saveCurrentPosition() {
    if (!currentBook) return;
    const ratio = getCurrentRatio();
    const state = getState();
    state.progress[currentBook.id] = {
      chapterIndex: currentChapterIndex,
      scrollRatio: Number(ratio.toFixed(4)),
      updatedAt: Date.now(),
    };
    saveAppState(state);
    updateFooterProgress(ratio);
  }

  function applyPageTransform(animate = true, dragOffsetPx = 0) {
    if (!isPagedMode()) {
      pageEl.style.transform = '';
      return;
    }
    pageEl.classList.toggle('no-anim', !animate);
    const x = -(currentPageIndex * pageStep) + dragOffsetPx;
    pageEl.style.transform = `translate3d(${Math.round(x)}px, 0, 0)`;
  }

  function layoutPages(targetRatio = null, jumpToEnd = false) {
    if (!currentBook || overlay.hidden) return;
    if (!isPagedMode()) {
      pageEl.style.transform = '';
      pageEl.style.removeProperty('--page-col-width');
      pageEl.style.removeProperty('--page-col-gap');
      if (targetRatio !== null) {
        const maxScroll = Math.max(0, scrollBox.scrollHeight - scrollBox.clientHeight);
        scrollBox.scrollTop = Math.round(maxScroll * targetRatio);
      }
      updateFooterProgress();
      return;
    }

    const cs = getComputedStyle(stageEl);
    const padL = parseFloat(cs.paddingLeft) || 16;
    const padR = parseFloat(cs.paddingRight) || 16;
    const colWidth = Math.max(220, Math.floor(stageEl.clientWidth - padL - padR));
    pageStep = colWidth + PAGE_GAP;

    pageEl.style.setProperty('--page-col-width', `${colWidth}px`);
    pageEl.style.setProperty('--page-col-gap', `${PAGE_GAP}px`);
    pageEl.classList.add('no-anim');
    pageEl.style.transform = 'translate3d(0, 0, 0)';
    void pageEl.offsetWidth;

    // Force layout flush and compute real column count without trailing phantom page
    const rawPages = Math.max(1, Math.round((pageEl.scrollWidth + PAGE_GAP) / pageStep));
    let realPages = rawPages;
    const lastEl = contentEl.lastElementChild || chapterHeadingEl;
    if (lastEl) {
      const pageLeft = pageEl.getBoundingClientRect().left;
      const lastRight = lastEl.getBoundingClientRect().right - pageLeft;
      if (lastRight > 0) {
        realPages = Math.max(1, Math.min(rawPages, Math.ceil((lastRight - 2) / pageStep)));
      }
    }
    totalPages = realPages;

    if (jumpToEnd) {
      currentPageIndex = totalPages - 1;
    } else if (targetRatio !== null) {
      currentPageIndex = Math.max(0, Math.min(totalPages - 1, Math.round(targetRatio * (totalPages - 1))));
    } else {
      currentPageIndex = Math.max(0, Math.min(totalPages - 1, currentPageIndex));
    }

    applyPageTransform(false);
    // Re-enable transitions on next frame
    requestAnimationFrame(() => pageEl.classList.remove('no-anim'));
    saveCurrentPosition();
  }

  function applyPrefs(preservePosition = true) {
    const prevRatio = preservePosition && currentBook && !overlay.hidden ? getCurrentRatio() : null;
    const { prefs } = getState();
    const mode = prefs.readingMode || 'paged';

    overlay.dataset.theme = prefs.theme;
    overlay.dataset.font = prefs.fontFamily;
    overlay.dataset.mode = mode;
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
    settingsSheet.querySelectorAll('[data-mode-opt]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.modeOpt === mode);
    });

    if (currentBook && !overlay.hidden) {
      requestAnimationFrame(() => layoutPages(prevRatio));
    }
  }

  function updateDoneButton() {
    if (!currentBook) return;
    const isDone = getState().completedBooks.includes(currentBook.id);
    toggleDoneBtn.textContent = isDone ? 'Книга отмечена прочитанной (снять)' : 'Отметить книгу прочитанной';
    toggleDoneBtn.classList.toggle('is-active', isDone);
  }

  async function hydrateChapterImages(bookId) {
    const imgs = contentEl.querySelectorAll('img[data-fb2-img]');
    const loaders = [];
    for (const img of imgs) {
      const binId = img.dataset.fb2Img;
      if (!binId) continue;
      const record = await getBookBinary(bookId, binId);
      if (record && record.base64) {
        loaders.push(
          new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = resolve;
            img.src = `data:${record.mime || 'image/jpeg'};base64,${record.base64}`;
          })
        );
      } else {
        img.closest('figure')?.remove();
      }
    }
    if (loaders.length) await Promise.all(loaders);
  }

  async function renderChapter(chapterIndex, targetScrollRatio = 0, jumpToEnd = false) {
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
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }

    requestAnimationFrame(() => {
      layoutPages(targetScrollRatio, jumpToEnd);
    });
  }

  function goNextPage() {
    if (!currentBook) return;
    if (!isPagedMode()) {
      if (currentChapterIndex < currentBook.chapters.length - 1) {
        renderChapter(currentChapterIndex + 1, 0, false);
      }
      return;
    }
    if (currentPageIndex < totalPages - 1) {
      currentPageIndex += 1;
      applyPageTransform(true);
      saveCurrentPosition();
    } else if (currentChapterIndex < currentBook.chapters.length - 1) {
      renderChapter(currentChapterIndex + 1, 0, false);
    }
  }

  function goPrevPage() {
    if (!currentBook) return;
    if (!isPagedMode()) {
      if (currentChapterIndex > 0) {
        renderChapter(currentChapterIndex - 1, 0, false);
      }
      return;
    }
    if (currentPageIndex > 0) {
      currentPageIndex -= 1;
      applyPageTransform(true);
      saveCurrentPosition();
    } else if (currentChapterIndex > 0) {
      renderChapter(currentChapterIndex - 1, 1, true);
    }
  }

  function renderTocAndBookmarks() {
    if (!currentBook) return;
    const state = getState();
    const bookBookmarks = state.bookmarks.filter((b) => b.bookId === currentBook.id);

    if (bookBookmarks.length > 0) {
      bookmarksWrap.hidden = false;
      if (clearBookmarksBtn) clearBookmarksBtn.hidden = bookBookmarks.length < 2;
      bookmarksListEl.innerHTML = bookBookmarks
        .map(
          (bm) => `
          <li class="bm-row" data-bm-row="${escapeHtml(bm.id)}">
            <div class="bm-swipe-bg" aria-hidden="true">Удалить</div>
            <div class="bm-row-fg">
              <button type="button" class="toc-item-btn bm-jump-btn" data-jump-bm="${escapeHtml(bm.id)}">
                ${escapeHtml(bm.label)}
              </button>
              <button type="button" class="bm-del-btn" data-del-bm="${escapeHtml(bm.id)}" aria-label="Удалить закладку" title="Удалить закладку">×</button>
            </div>
          </li>`
        )
        .join('');

      bookmarksListEl.querySelectorAll('[data-jump-bm]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const bm = bookBookmarks.find((x) => x.id === btn.dataset.jumpBm);
          if (bm) {
            tocSheet.hidden = true;
            renderChapter(bm.chapterIndex, bm.scrollRatio || 0, false);
          }
        });
      });

      bookmarksListEl.querySelectorAll('[data-del-bm]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteBookmarkById(btn.dataset.delBm);
        });
      });

      bookmarksListEl.querySelectorAll('.bm-row').forEach((row) => {
        const fg = row.querySelector('.bm-row-fg');
        if (fg) attachBookmarkSwipe(fg, row.dataset.bmRow);
      });
    } else {
      bookmarksWrap.hidden = true;
      if (clearBookmarksBtn) clearBookmarksBtn.hidden = true;
    }

    tocListEl.innerHTML = currentBook.chapters
      .map(
        (ch, idx) => `
        <li>
          <button type="button" class="toc-item-btn ${idx === currentChapterIndex ? 'is-active' : ''}" data-ch-idx="${idx}">
            ${idx + 1}. ${escapeHtml(ch.title)}
          </button>
        </li>`
      )
      .join('');

    tocListEl.querySelectorAll('[data-ch-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        tocSheet.hidden = true;
        renderChapter(Number(btn.dataset.chIdx), 0, false);
      });
    });
  }

  async function openBook(bookId) {
    const book = await getStoredBook(bookId);
    if (!book || !book.chapters || book.chapters.length === 0) {
      onNotify('Книга ещё не загружена. Выберите файл FB2 в разделе «Настройки».');
      return false;
    }
    currentBook = book;
    applyPrefs(false);
    updateDoneButton();

    const state = getState();
    const saved = state.progress[bookId];
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    await renderChapter(saved?.chapterIndex || 0, saved?.scrollRatio || 0, false);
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

  // --- Touch Swipe Left/Right + Tap Edge Page Turning ---
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartTime = 0;
  let swipeLocked = false;
  let swipeActive = false;

  scrollBox.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 1) return;
      if (!settingsSheet.hidden || !tocSheet.hidden || !noteSheet.hidden) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchStartTime = Date.now();
      swipeLocked = false;
      swipeActive = true;
    },
    { passive: true }
  );

  scrollBox.addEventListener(
    'touchmove',
    (e) => {
      if (!swipeActive || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - touchStartX;
      const dy = e.touches[0].clientY - touchStartY;

      if (!swipeLocked) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          swipeLocked = true;
          pageEl.classList.add('is-dragging');
        } else if (Math.abs(dy) > 12) {
          swipeActive = false;
          return;
        }
      }

      if (swipeLocked) {
        e.preventDefault();
        if (isPagedMode()) {
          applyPageTransform(false, dx * 0.38);
        }
      }
    },
    { passive: false }
  );

  scrollBox.addEventListener(
    'touchend',
    (e) => {
      if (!swipeActive) return;
      swipeActive = false;
      pageEl.classList.remove('is-dragging');
      const touch = e.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - touchStartX;
      const elapsed = Date.now() - touchStartTime;

      if (swipeLocked) {
        const isFastFlick = elapsed < 250 && Math.abs(dx) > 22;
        if (dx < -40 || (isFastFlick && dx < 0)) {
          goNextPage();
        } else if (dx > 40 || (isFastFlick && dx > 0)) {
          goPrevPage();
        } else if (isPagedMode()) {
          applyPageTransform(true, 0);
        }
      }
    },
    { passive: true }
  );

  // Tap left/right screen edge in paged mode (ignoring footnotes, buttons, links)
  scrollBox.addEventListener('click', (e) => {
    if (!isPagedMode() || !currentBook) return;
    if (!settingsSheet.hidden || !tocSheet.hidden || !noteSheet.hidden) return;
    if (e.target.closest('button, a, .fb2-note-ref, img')) return;
    const sel = window.getSelection?.();
    if (sel && sel.toString().trim().length > 0) return;

    const rect = scrollBox.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX >= 0.74) {
      goNextPage();
    } else if (relX <= 0.26) {
      goPrevPage();
    }
  });

  // Keyboard arrows on PC
  document.addEventListener('keydown', (e) => {
    if (overlay.hidden) return;
    if (!settingsSheet.hidden || !tocSheet.hidden || !noteSheet.hidden) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      goNextPage();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      goPrevPage();
    }
  });

  // Recalculate pages cleanly on resize / orientation change
  window.addEventListener('resize', () => {
    if (overlay.hidden || !currentBook) return;
    const ratio = getCurrentRatio();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => layoutPages(ratio), 120);
  });

  // Event wiring
  document.getElementById('readerCloseBtn').addEventListener('click', closeReader);
  document.getElementById('readerSettingsBtn').addEventListener('click', () => {
    applyPrefs(false);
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

  // Bookmark toggle button (adds or removes bookmark on current page, prevents duplicates)
  bookmarkBtn.addEventListener('click', () => {
    if (!currentBook) return;
    const state = getState();
    const existing = getMatchingCurrentBookmarks(state);
    if (existing.length > 0) {
      const idsToRemove = new Set(existing.map((b) => b.id));
      state.bookmarks = state.bookmarks.filter((b) => !idsToRemove.has(b.id));
      saveAppState(state);
      updateBookmarkButtonState();
      if (!tocSheet.hidden) renderTocAndBookmarks();
      onNotify('Закладка снята.');
      return;
    }

    const ratio = getCurrentRatio();
    const chTitle = currentBook.chapters[currentChapterIndex]?.title || `Глава ${currentChapterIndex + 1}`;
    const posLabel = isPagedMode()
      ? `стр. ${currentPageIndex + 1}/${totalPages}`
      : `${Math.round(ratio * 100)}%`;
    state.bookmarks.unshift({
      id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      bookId: currentBook.id,
      chapterIndex: currentChapterIndex,
      pageIndex: isPagedMode() ? currentPageIndex : null,
      totalPages: isPagedMode() ? totalPages : null,
      scrollRatio: Number(ratio.toFixed(4)),
      label: `${chTitle} (${posLabel})`,
      createdAt: Date.now(),
    });
    saveAppState(state);
    updateBookmarkButtonState();
    if (!tocSheet.hidden) renderTocAndBookmarks();
    onNotify('Закладка сохранена в оглавлении.');
  });

  clearBookmarksBtn?.addEventListener('click', () => {
    if (!currentBook) return;
    const state = getState();
    state.bookmarks = state.bookmarks.filter((b) => b.bookId !== currentBook.id);
    saveAppState(state);
    updateBookmarkButtonState();
    renderTocAndBookmarks();
    onNotify('Все закладки в этой книге удалены.');
  });

  // Chapter & footer page navigation
  prevBtn.addEventListener('click', () => renderChapter(currentChapterIndex - 1, 0, false));
  nextBtn.addEventListener('click', () => renderChapter(currentChapterIndex + 1, 0, false));
  footerPrevBtn.addEventListener('click', goPrevPage);
  footerNextBtn.addEventListener('click', goNextPage);

  // Debounced scroll persistence (for scroll mode)
  scrollBox.addEventListener(
    'scroll',
    () => {
      if (isPagedMode()) return;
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
      applyPrefs(true);
    });
  });

  settingsSheet.querySelectorAll('[data-font-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const state = getState();
      state.prefs.fontFamily = btn.dataset.fontOpt;
      saveAppState(state);
      applyPrefs(true);
    });
  });

  document.getElementById('fontSmallerBtn').addEventListener('click', () => {
    const state = getState();
    state.prefs.fontSize = Math.max(16, state.prefs.fontSize - 2);
    saveAppState(state);
    applyPrefs(true);
  });

  document.getElementById('fontLargerBtn').addEventListener('click', () => {
    const state = getState();
    state.prefs.fontSize = Math.min(30, state.prefs.fontSize + 2);
    saveAppState(state);
    applyPrefs(true);
  });

  settingsSheet.querySelectorAll('[data-lh-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const state = getState();
      state.prefs.lineHeight = Number(btn.dataset.lhOpt);
      saveAppState(state);
      applyPrefs(true);
    });
  });

  settingsSheet.querySelectorAll('[data-mode-opt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const state = getState();
      state.prefs.readingMode = btn.dataset.modeOpt;
      saveAppState(state);
      applyPrefs(true);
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
    goNextPage,
    goPrevPage,
  };
}
