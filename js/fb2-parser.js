/**
 * Fault-tolerant FB2 XML decoder, parser, and canonical Witcher book matcher.
 * Works identically in browsers and Node.js without external dependencies.
 */

export function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/\.fb2$/i, '')
    .replace(/^[\d.+_\-\s]+/, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Detects XML encoding from BOM or <?xml ... encoding="..."?> and decodes bytes.
 * Handles UTF-8, Windows-1251, KOI8-R, UTF-16LE/BE.
 */
export function decodeFb2Bytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes);
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes);
    }
  }
  const headAscii = new TextDecoder('latin1').decode(bytes.subarray(0, 512));
  const encMatch = headAscii.match(/encoding\s*=\s*["']([^"']+)["']/i);
  const declared = encMatch ? encMatch[1].trim().toLowerCase() : 'utf-8';

  try {
    if (declared === 'utf-8' || declared === 'utf8') {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    }
    return new TextDecoder(declared).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1251').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

/**
 * Matches a filename and/or FB2 metadata title against canonical books from guide.json.
 */
export function matchBookSlot(filename, metadataTitle, booksConfig) {
  const normFile = normalizeText(filename);
  const normMeta = normalizeText(metadataTitle);
  const haystack = `${normFile} ${normMeta}`.trim();

  // Pass 1: exact normalized title match
  for (const book of booksConfig) {
    const normCanon = normalizeText(book.title);
    if (normFile === normCanon || normMeta === normCanon) {
      return book;
    }
  }

  // Pass 2: pattern match (longest pattern wins to avoid ambiguity)
  let best = null;
  let bestLen = 0;
  for (const book of booksConfig) {
    const patterns = [book.title, ...(book.matchPatterns || [])];
    for (const pat of patterns) {
      const np = normalizeText(pat);
      if (np && haystack.includes(np) && np.length > bestLen) {
        best = book;
        bestLen = np.length;
      }
    }
  }
  return best;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/g, '\u00a0')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&hellip;/g, '…')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function stripTags(xml) {
  return decodeXmlEntities(String(xml || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

/**
 * Lightweight, fault-tolerant FB2 XML tree builder that never crashes on minor XML errors
 * common in real-world Russian FB2 editions.
 */
function parseSimpleXmlNodes(xml) {
  const root = { tag: '#root', attrs: {}, children: [] };
  const stack = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([a-zA-Z0-9_:-]+)([^>]*?)(\/?)>|([^<]+)/g;
  let m;

  while ((m = tokenRe.exec(xml)) !== null) {
    const parent = stack[stack.length - 1];
    if (m[1] !== undefined) {
      parent.children.push({ text: m[1] });
    } else if (m[6] !== undefined) {
      parent.children.push({ text: decodeXmlEntities(m[6]) });
    } else if (m[3]) {
      const isClose = m[2] === '/';
      const tag = m[3].toLowerCase().replace(/^.*:/, '');
      const isSelfClose = m[5] === '/' || tag === 'empty-line' || tag === 'image';

      if (isClose) {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tag === tag) {
            stack.length = i;
            break;
          }
        }
      } else {
        const attrs = {};
        const attrStr = m[4] || '';
        const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let am;
        while ((am = attrRe.exec(attrStr)) !== null) {
          const k = am[1].toLowerCase().replace(/^.*:/, '');
          attrs[k] = decodeXmlEntities(am[2] !== undefined ? am[2] : am[3]);
        }
        const node = { tag, attrs, children: [] };
        parent.children.push(node);
        if (!isSelfClose) {
          stack.push(node);
        }
      }
    }
  }
  return root;
}

function getNodeText(node) {
  if (!node) return '';
  if (node.text !== undefined) return node.text;
  return (node.children || []).map(getNodeText).join('');
}

function findFirst(node, tag) {
  if (!node || !node.children) return null;
  for (const ch of node.children) {
    if (ch.tag === tag) return ch;
    const nested = findFirst(ch, tag);
    if (nested) return nested;
  }
  return null;
}

function renderInline(node) {
  if (node.text !== undefined) return escapeHtml(node.text);
  const inner = (node.children || []).map(renderInline).join('');
  switch (node.tag) {
    case 'emphasis':
      return `<em>${inner}</em>`;
    case 'strong':
      return `<strong>${inner}</strong>`;
    case 'sup':
      return `<sup>${inner}</sup>`;
    case 'sub':
      return `<sub>${inner}</sub>`;
    case 'strikethrough':
      return `<del>${inner}</del>`;
    case 'a': {
      const href = node.attrs.href || '';
      const targetId = href.replace(/^#/, '');
      if (node.attrs.type === 'note' || targetId) {
        const label = inner.trim() || '*';
        return `<button type="button" class="fb2-note-ref" data-note-id="${escapeHtml(targetId)}" aria-label="Примечание">${label}</button>`;
      }
      return inner;
    }
    case 'image': {
      const imgId = (node.attrs.href || '').replace(/^#/, '');
      if (!imgId) return '';
      return `<img class="fb2-inline-img" data-fb2-img="${escapeHtml(imgId)}" alt="Иллюстрация" loading="lazy">`;
    }
    default:
      return inner;
  }
}

function renderBlock(node) {
  if (node.text !== undefined) {
    const trimmed = node.text.trim();
    return trimmed ? `<p>${escapeHtml(trimmed)}</p>` : '';
  }
  switch (node.tag) {
    case 'title': {
      const text = (node.children || []).map(getNodeText).join(' ').replace(/\s+/g, ' ').trim();
      return text ? `<h3 class="fb2-subhead">${escapeHtml(text)}</h3>` : '';
    }
    case 'subtitle':
      return `<h4 class="fb2-subtitle">${(node.children || []).map(renderInline).join('')}</h4>`;
    case 'p': {
      const html = (node.children || []).map(renderInline).join('').trim();
      return html ? `<p>${html}</p>` : '';
    }
    case 'empty-line':
      return `<div class="fb2-break" aria-hidden="true"></div>`;
    case 'epigraph': {
      const body = (node.children || []).map(renderBlock).join('');
      return `<blockquote class="fb2-epigraph">${body}</blockquote>`;
    }
    case 'text-author':
      return `<p class="fb2-text-author">${(node.children || []).map(renderInline).join('')}</p>`;
    case 'cite':
      return `<blockquote class="fb2-cite">${(node.children || []).map(renderBlock).join('')}</blockquote>`;
    case 'poem': {
      const stanzas = (node.children || []).map(renderBlock).join('');
      return `<div class="fb2-poem">${stanzas}</div>`;
    }
    case 'stanza': {
      const lines = (node.children || []).map(renderBlock).join('');
      return `<div class="fb2-stanza">${lines}</div>`;
    }
    case 'v':
      return `<p class="fb2-verse">${(node.children || []).map(renderInline).join('')}</p>`;
    case 'image': {
      const imgId = (node.attrs.href || '').replace(/^#/, '');
      if (!imgId) return '';
      return `<figure class="fb2-figure"><img data-fb2-img="${escapeHtml(imgId)}" alt="Иллюстрация из книги" loading="lazy"></figure>`;
    }
    case 'section':
      return (node.children || []).map(renderBlock).join('');
    default:
      return (node.children || []).map(renderBlock).join('');
  }
}

function extractTitleText(sectionNode, fallbackIndex) {
  const titleNode = (sectionNode.children || []).find((c) => c.tag === 'title');
  if (!titleNode) return `Глава ${fallbackIndex}`;
  const parts = (titleNode.children || [])
    .map((c) => getNodeText(c).replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return parts.join(' — ') || `Глава ${fallbackIndex}`;
}

function collectChapters(bodyNode) {
  const chapters = [];
  const topSections = (bodyNode.children || []).filter((c) => c.tag === 'section');

  function visitSection(sec, prefixTitle) {
    const childSections = (sec.children || []).filter((c) => c.tag === 'section');
    const directContent = (sec.children || []).filter((c) => c.tag !== 'section' && c.tag !== 'title');
    const secTitle = extractTitleText(sec, chapters.length + 1);
    const fullTitle = prefixTitle ? `${prefixTitle}: ${secTitle}` : secTitle;

    // If section has sub-sections (e.g., Part -> Chapters), emit intro if substantial, then recurse
    if (childSections.length > 0) {
      const introHtml = directContent.map(renderBlock).join('').trim();
      if (introHtml.length > 40) {
        chapters.push({ title: fullTitle, html: introHtml });
      }
      for (const sub of childSections) {
        visitSection(sub, childSections.length > 1 && topSections.length > 1 ? secTitle : '');
      }
    } else {
      const html = directContent.map(renderBlock).join('').trim();
      if (html) {
        chapters.push({ title: fullTitle, html });
      }
    }
  }

  if (topSections.length === 0) {
    const html = (bodyNode.children || []).map(renderBlock).join('').trim();
    if (html) chapters.push({ title: 'Текст', html });
  } else {
    for (const sec of topSections) {
      visitSection(sec, '');
    }
  }

  return chapters;
}

/**
 * Parses an FB2 XML string into structured metadata, chapters, footnotes, and binaries.
 */
export function parseFb2XmlString(xmlString) {
  // Fast-extract binaries via regex before DOM/tree walk to keep parsing blazing fast on huge illustrated FB2s
  const binaries = {};
  const binaryOrder = [];
  const strippedXml = xmlString.replace(
    /<binary\b([^>]*)>([\s\S]*?)<\/binary>/gi,
    (_, attrPart, b64Raw) => {
      const idMatch = attrPart.match(/\bid\s*=\s*["']([^"']+)["']/i);
      const mimeMatch = attrPart.match(/\bcontent-type\s*=\s*["']([^"']+)["']/i);
      if (idMatch) {
        const id = decodeXmlEntities(idMatch[1]);
        const mime = mimeMatch ? decodeXmlEntities(mimeMatch[1]) : 'image/jpeg';
        const base64 = b64Raw.replace(/\s+/g, '');
        if (base64.length > 0) {
          binaries[id] = { mime, base64 };
          binaryOrder.push(id);
        }
      }
      return '';
    }
  );

  const tree = parseSimpleXmlNodes(strippedXml);
  const fbRoot = findFirst(tree, 'fictionbook') || tree;

  // Metadata
  const titleInfo = findFirst(fbRoot, 'title-info');
  const titleNode = findFirst(titleInfo, 'book-title');
  const title = titleNode ? getNodeText(titleNode).replace(/\s+/g, ' ').trim() : '';

  const authorNode = findFirst(titleInfo, 'author');
  let author = '';
  if (authorNode) {
    const fn = getNodeText(findFirst(authorNode, 'first-name')).trim();
    const mn = getNodeText(findFirst(authorNode, 'middle-name')).trim();
    const ln = getNodeText(findFirst(authorNode, 'last-name')).trim();
    author = [fn, mn, ln].filter(Boolean).join(' ');
  }

  const coverpage = findFirst(titleInfo, 'coverpage');
  const coverImgNode = findFirst(coverpage, 'image');
  const coverId = coverImgNode ? (coverImgNode.attrs.href || '').replace(/^#/, '') : '';

  // Bodies: main body + notes body
  const bodies = (fbRoot.children || []).filter((c) => c.tag === 'body');
  const mainBody = bodies.find((b) => (b.attrs.name || '').toLowerCase() !== 'notes') || bodies[0];
  const notesBodies = bodies.filter((b) => (b.attrs.name || '').toLowerCase() === 'notes');

  const notes = {};
  for (const nb of notesBodies) {
    const collectNotes = (node) => {
      if (!node || !node.children) return;
      for (const ch of node.children) {
        if (ch.tag === 'section' && ch.attrs.id) {
          const textParts = (ch.children || [])
            .filter((x) => x.tag !== 'title')
            .map((x) => getNodeText(x).replace(/\s+/g, ' ').trim())
            .filter(Boolean);
          notes[ch.attrs.id] = textParts.join(' ');
        }
        collectNotes(ch);
      }
    };
    collectNotes(nb);
  }

  const chapters = mainBody ? collectChapters(mainBody) : [];

  return {
    title,
    author,
    coverId,
    chapters,
    notes,
    binaries,
    binaryOrder,
  };
}
