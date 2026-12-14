/**
 * Renders all reactive Guide sections with spoiler-level filtering and direct reader hooks.
 */

function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderSpoilerControls(guide, state) {
  const select = document.getElementById('spoilerSelect');
  if (select.options.length === 0) {
    for (const lvl of guide.spoilerLevels) {
      const opt = document.createElement('option');
      opt.value = String(lvl.level);
      opt.textContent = lvl.label;
      select.appendChild(opt);
    }
  }
  select.value = String(state.spoilerLevel);

  const summary = document.getElementById('spoilerSummaryText');
  if (state.spoilerLevel === 0) {
    summary.textContent = 'Показаны только безопасные вводные сведения — сюжетные тайны всех книг скрыты.';
  } else if (state.spoilerLevel >= 9) {
    summary.textContent = 'Открыты все статьи и полные биографии героев без ограничений.';
  } else {
    const cur = guide.spoilerLevels.find((l) => l.level === state.spoilerLevel);
    summary.textContent = `Открыта справка до уровня «${cur?.short || 'Книга ' + state.spoilerLevel}». Всё, что случится дальше, скрыто.`;
  }
}

export function renderHeroStatus(guide, state, storedBooksMap, onOpenBook) {
  const box = document.getElementById('heroStatusBox');
  const primaryBtn = document.getElementById('heroPrimaryAction');
  const heroImportBtn = document.getElementById('heroImportBtn');
  const loadedCount = storedBooksMap.size;
  const allLoaded = loadedCount >= guide.books.length;

  if (heroImportBtn) {
    heroImportBtn.hidden = allLoaded;
    if (!allLoaded) {
      heroImportBtn.textContent =
        loadedCount > 0 ? `Добавить книги (${loadedCount}/${guide.books.length})` : 'Загрузить книги FB2';
    }
  }

  // Find most recently read book that is currently loaded
  let recentBookId = null;
  let recentTs = 0;
  for (const [bookId, prog] of Object.entries(state.progress || {})) {
    if (storedBooksMap.has(bookId) && (prog.updatedAt || 0) > recentTs) {
      recentTs = prog.updatedAt;
      recentBookId = bookId;
    }
  }

  if (recentBookId) {
    const bookDef = guide.books.find((b) => b.id === recentBookId);
    const meta = storedBooksMap.get(recentBookId);
    const prog = state.progress[recentBookId];
    const chNum = (prog.chapterIndex || 0) + 1;
    const chTotal = meta?.chapterCount || 1;

    primaryBtn.textContent = `Продолжить: ${bookDef?.title || meta.title}`;
    primaryBtn.href = '#books';
    primaryBtn.onclick = (e) => {
      e.preventDefault();
      onOpenBook(recentBookId);
    };

    box.innerHTML = `
      <h2 class="hero-status-title">Вы остановились здесь</h2>
      <p class="hero-status-text"><strong>${esc(bookDef?.title || meta.title)}</strong> — глава ${chNum} из ${chTotal}. В памяти устройства книг: ${loadedCount} из ${guide.books.length}.</p>
      <button type="button" class="btn btn-primary" id="heroResumeBtn">Открыть книгу</button>
    `;
    box.querySelector('#heroResumeBtn').addEventListener('click', () => onOpenBook(recentBookId));
  } else if (loadedCount > 0) {
    const firstLoaded = guide.books.find((b) => storedBooksMap.has(b.id));
    primaryBtn.textContent = 'Начать знакомство';
    primaryBtn.href = '#intro';
    primaryBtn.onclick = null;

    box.innerHTML = `
      <h2 class="hero-status-title">${allLoaded ? 'Все книги на месте' : 'Библиотека готова'}</h2>
      <p class="hero-status-text">${
        allLoaded
          ? `Все ${guide.books.length} томов сохранены на устройстве и открываются без интернета. Начните с короткого введения или сразу откройте первую книгу.`
          : `Загружено томов: ${loadedCount} из ${guide.books.length}. Начните с короткого введения или откройте первую книгу саги.`
      }</p>
      <button type="button" class="btn btn-primary" id="heroStartFirstBtn">Открыть «${esc(firstLoaded?.title || 'книгу')}»</button>
    `;
    if (firstLoaded) {
      box.querySelector('#heroStartFirstBtn').addEventListener('click', () => onOpenBook(firstLoaded.id));
    }
  } else {
    primaryBtn.textContent = 'Начать знакомство';
    primaryBtn.href = '#intro';
    primaryBtn.onclick = null;

    box.innerHTML = `
      <h2 class="hero-status-title">Личная полка ждёт файлы</h2>
      <p class="hero-status-text">Путеводитель уже работает полностью. Когда будете готовы читать сами книги, выберите папку FB2 или ZIP — файлы останутся только у вас.</p>
      <a href="#books" class="btn btn-secondary">Посмотреть порядок чтения</a>
    `;
  }
}

export function renderIntro(guide, activeIntroId, onSelectIntro) {
  const tabsEl = document.getElementById('introTabs');
  const panelEl = document.getElementById('introPanel');
  const current = guide.intro.find((x) => x.id === activeIntroId) || guide.intro[0];

  tabsEl.innerHTML = guide.intro
    .map(
      (item) => `
      <button type="button" class="intro-tab ${item.id === current.id ? 'is-active' : ''}" role="tab" aria-selected="${item.id === current.id}" data-intro-id="${esc(item.id)}">
        ${esc(item.title)}
      </button>`
    )
    .join('');

  tabsEl.querySelectorAll('[data-intro-id]').forEach((btn) => {
    btn.addEventListener('click', () => onSelectIntro(btn.dataset.introId));
  });

  panelEl.innerHTML = `
    <h3 class="intro-panel-title">${esc(current.title)}</h3>
    <p class="intro-panel-lead">${esc(current.lead)}</p>
    <p class="intro-panel-body">${esc(current.body)}</p>
  `;
}

export function renderBooks(guide, state, storedBooksMap, { onOpenBook, onOpenMaps, onOpenImport }) {
  const statsEl = document.getElementById('booksStats');
  const booksImportBtn = document.getElementById('booksImportBtn');
  const container = document.getElementById('booksContainer');
  const loadedCount = storedBooksMap.size;
  const allLoaded = loadedCount >= guide.books.length;
  const doneCount = state.completedBooks.length;

  if (booksImportBtn) {
    booksImportBtn.hidden = allLoaded;
  }

  statsEl.innerHTML = allLoaded
    ? `Все <strong>${guide.books.length} книг</strong> готовы к чтению · Прочитано: <strong>${doneCount}</strong>`
    : `Загружено книг: <strong>${loadedCount} из ${guide.books.length}</strong> · Прочитано: <strong>${doneCount}</strong>`;

  const groups = [
    { key: 'main', label: 'Основная сага — семь книг по порядку' },
    { key: 'prequel', label: 'Приквелы — читать после финала саги' },
    { key: 'extra', label: 'Бонус и справочники из вашей библиотеки' },
  ];

  const html = groups
    .map((group) => {
      const items = guide.books.filter((b) =>
        group.key === 'extra' ? b.category === 'bonus' || b.category === 'companion' : b.category === group.key
      );
      const rows = items
        .map((book) => {
          const stored = storedBooksMap.get(book.id);
          const isLoaded = Boolean(stored);
          const isDone = state.completedBooks.includes(book.id);
          const prog = state.progress[book.id];
          const chCount = stored?.chapterCount || 0;
          const pct =
            isDone
              ? 100
              : prog && chCount > 0
                ? Math.min(99, Math.round(((prog.chapterIndex + (prog.scrollRatio || 0)) / chCount) * 100))
                : 0;

          let statusLine = `${book.categoryLabel} · ${book.year}`;
          if (isDone) statusLine += ' · Прочитана';
          else if (prog && chCount > 0) statusLine += ` · Глава ${prog.chapterIndex + 1} из ${chCount}`;
          else if (isLoaded) statusLine += ` · Готова к чтению (${chCount} глав)`;

          let actionHtml = '';
          if (book.id === 'maps-book' && isLoaded) {
            actionHtml = `
              <button type="button" class="btn btn-primary" data-open-maps="true">Открыть карты</button>
              <button type="button" class="btn btn-secondary" data-open-book="${esc(book.id)}">Как книгу</button>
            `;
          } else if (isLoaded) {
            const btnText = prog && !isDone ? 'Продолжить чтение' : 'Читать книгу';
            actionHtml = `<button type="button" class="btn btn-primary" data-open-book="${esc(book.id)}">${btnText}</button>`;
          } else {
            actionHtml = `<button type="button" class="btn btn-secondary" data-trigger-import="true">Загрузить FB2</button>`;
          }

          return `
            <li class="book-row ${isLoaded ? 'is-loaded' : ''} ${isDone ? 'is-done' : ''}">
              <div class="book-order-mark" aria-label="Порядок ${book.order}">${isDone ? '✓' : book.order}</div>
              <div>
                <h4 class="book-title">${esc(book.title)}</h4>
                <p class="book-meta">${esc(statusLine)}</p>
                <p class="book-synopsis">${esc(book.synopsis)}</p>
                ${pct > 0 ? `<div class="book-progress-bar" aria-label="Прогресс ${pct}%"><div class="book-progress-fill" style="width:${pct}%"></div></div>` : ''}
              </div>
              <div class="book-actions">${actionHtml}</div>
            </li>
          `;
        })
        .join('');

      return `
        <h3 class="books-group-title">${esc(group.label)}</h3>
        <ol class="book-ledger">${rows}</ol>
      `;
    })
    .join('');

  container.innerHTML = html;

  container.querySelectorAll('[data-open-book]').forEach((btn) => {
    btn.addEventListener('click', () => onOpenBook(btn.dataset.openBook));
  });
  container.querySelectorAll('[data-open-maps]').forEach((btn) => {
    btn.addEventListener('click', () => onOpenMaps());
  });
  container.querySelectorAll('[data-trigger-import]').forEach((btn) => {
    btn.addEventListener('click', () => onOpenImport());
  });
}

export function renderCharacters(guide, state) {
  const notice = document.getElementById('charactersNotice');
  const container = document.getElementById('charactersContainer');
  const visible = guide.characters.filter((c) => c.minBook <= state.spoilerLevel);
  const hiddenCount = guide.characters.length - visible.length;

  notice.innerHTML =
    hiddenCount > 0
      ? `Показано героев: <strong>${visible.length} из ${guide.characters.length}</strong>. Ещё ${hiddenCount} появятся позже по сюжету, чтобы не раскрыть интригу заранее.`
      : `Открыты все <strong>${visible.length} ключевых героев</strong> саги.`;

  container.innerHTML = visible
    .map((ch) => {
      const unlockedTiers = ch.tiers.filter((t) => t.book <= state.spoilerLevel);
      const lockedTiers = ch.tiers.filter((t) => t.book > state.spoilerLevel);
      return `
        <article class="character-entry">
          <div class="character-head">
            <h3 class="character-name">${esc(ch.name)}</h3>
            <span class="character-faction">${esc(ch.faction)}</span>
          </div>
          <p class="character-epithet">${esc(ch.epithet)}</p>
          ${unlockedTiers.map((t) => `<p class="character-tier-text">${esc(t.text)}</p>`).join('')}
          ${
            lockedTiers.length > 0
              ? `<p class="character-locked-hint">Продолжение биографии откроется на книге ${lockedTiers[0].book}.</p>`
              : ''
          }
        </article>
      `;
    })
    .join('');
}

export function renderBestiary(guide, state, storedBooksMap, activeCategory, { onSelectCategory, onOpenBook, onOpenImport }) {
  const callout = document.getElementById('bestiaryCompanionBox');
  const filtersEl = document.getElementById('bestiaryFilters');
  const container = document.getElementById('bestiaryContainer');

  const hasBook = storedBooksMap.has('bestiary-book');
  if (hasBook) {
    callout.innerHTML = `
      <p><strong>Полная книга «Бестиарий» Сапковского загружена.</strong> Вы можете листать краткие заметки ниже или открыть полный том в читалке.</p>
      <button type="button" class="btn btn-primary" id="openBestiaryBookBtn">Открыть полный Бестиарий</button>
    `;
    callout.querySelector('#openBestiaryBookBtn').addEventListener('click', () => onOpenBook('bestiary-book'));
  } else {
    callout.innerHTML = `
      <p>Здесь собраны главные существа из саги. Когда вы загрузите файл <strong>Бестиарий</strong> из вашей папки, здесь появится кнопка к полной книге.</p>
      <button type="button" class="btn btn-secondary" id="importBestiaryBtn">Загрузить книги</button>
    `;
    callout.querySelector('#importBestiaryBtn').addEventListener('click', () => onOpenImport());
  }

  const categories = ['Все', ...new Set(guide.bestiary.map((b) => b.category))];
  filtersEl.innerHTML = categories
    .map(
      (cat) => `
      <button type="button" class="filter-btn ${cat === activeCategory ? 'is-active' : ''}" data-bestiary-cat="${esc(cat)}">
        ${esc(cat)}
      </button>`
    )
    .join('');

  filtersEl.querySelectorAll('[data-bestiary-cat]').forEach((btn) => {
    btn.addEventListener('click', () => onSelectCategory(btn.dataset.bestiaryCat));
  });

  const filtered = guide.bestiary.filter((item) => {
    const matchCat = activeCategory === 'Все' || item.category === activeCategory;
    const matchSpoiler = item.firstBook <= Math.max(1, state.spoilerLevel);
    return matchCat && matchSpoiler;
  });

  container.innerHTML = filtered
    .map(
      (b) => `
      <article class="bestiary-item">
        <div class="bestiary-top">
          <h3 class="bestiary-name">${esc(b.name)}</h3>
          <span class="bestiary-cat">${esc(b.category)}</span>
        </div>
        <p class="bestiary-summary">${esc(b.summary)}</p>
        <p class="bestiary-vuln"><strong>Уязвимость и заметка:</strong> ${esc(b.vulnerabilities)}</p>
      </article>`
    )
    .join('');
}

export function renderRealms(guide, state, storedBooksMap, { onOpenMaps, onOpenImport }) {
  const callout = document.getElementById('mapsCompanionBox');
  const container = document.getElementById('realmsContainer');

  const hasMaps = storedBooksMap.has('maps-book');
  if (hasMaps) {
    const imgCount = storedBooksMap.get('maps-book')?.imageCount || 0;
    callout.innerHTML = `
      <p><strong>Атлас «Карты мира Ведьмака» подключён</strong> (иллюстраций: ${imgCount}). Откройте карты с крупным приближением прямо здесь.</p>
      <button type="button" class="btn btn-primary" id="openMapsViewerBtn">Открыть карты с увеличением</button>
    `;
    callout.querySelector('#openMapsViewerBtn').addEventListener('click', () => onOpenMaps());
  } else {
    callout.innerHTML = `
      <p>Когда загрузите файл <strong>Карты мира Ведьмака.fb2</strong>, здесь откроется просмотрщик всех карт Континента с крупным масштабом.</p>
      <button type="button" class="btn btn-secondary" id="importMapsBtn">Загрузить файлы</button>
    `;
    callout.querySelector('#importMapsBtn').addEventListener('click', () => onOpenImport());
  }

  const visible = guide.realms.filter((r) => r.firstBook <= Math.max(2, state.spoilerLevel));
  container.innerHTML = visible
    .map(
      (r) => `
      <article class="realm-item">
        <h3 class="realm-name">${esc(r.name)}</h3>
        <p class="realm-region">${esc(r.region)}</p>
        <p class="realm-summary">${esc(r.summary)}</p>
      </article>`
    )
    .join('');
}

export function renderGlossary(guide, state, activeGroup, onSelectGroup) {
  const filtersEl = document.getElementById('glossaryFilters');
  const container = document.getElementById('glossaryContainer');

  const unlocked = guide.glossary.filter((g) => g.minBook <= state.spoilerLevel);
  const groups = ['Все', ...new Set(unlocked.map((g) => g.group))];
  const safeGroup = groups.includes(activeGroup) ? activeGroup : 'Все';

  filtersEl.innerHTML = groups
    .map(
      (grp) => `
      <button type="button" class="filter-btn ${grp === safeGroup ? 'is-active' : ''}" data-gloss-grp="${esc(grp)}">
        ${esc(grp)}
      </button>`
    )
    .join('');

  filtersEl.querySelectorAll('[data-gloss-grp]').forEach((btn) => {
    btn.addEventListener('click', () => onSelectGroup(btn.dataset.glossGrp));
  });

  const shown = unlocked.filter((g) => safeGroup === 'Все' || g.group === safeGroup);
  container.innerHTML = shown
    .map(
      (item) => `
      <article class="glossary-item">
        <h3 class="glossary-term">${esc(item.term)}</h3>
        <p class="glossary-group">${esc(item.group)}</p>
        <p class="glossary-text">${esc(item.text)}</p>
      </article>`
    )
    .join('');
}

export function renderLibraryChecklist(guide, storedBooksMap) {
  const list = document.getElementById('libraryChecklist');
  list.innerHTML = guide.books
    .map((book) => {
      const ok = storedBooksMap.has(book.id);
      return `
        <li class="library-check-item">
          <span>${book.order}. ${esc(book.title)}</span>
          <span class="${ok ? 'status-ok' : 'status-wait'}">${ok ? 'Загружена' : 'Ожидает'}</span>
        </li>
      `;
    })
    .join('');
}
