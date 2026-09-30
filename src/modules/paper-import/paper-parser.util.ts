export interface ParsedPaper {
  title: string;
  abstract?: string;
  authors: string[];
  doi?: string;
  year?: number;
  journal?: string;
  sourceId?: string;
}

export function parseRis(content: string, searchSourceId?: string): ParsedPaper[] {
  const papers: ParsedPaper[] = [];
  const lines = content.split(/\r?\n/);

  let currentTitle = '';
  let currentAbstract = '';
  const currentAuthors: string[] = [];
  let currentDoi: string | undefined;
  let currentYear: number | undefined;
  let currentJournal: string | undefined;
  let hasContent = false;

  const pushCurrent = () => {
    if (hasContent && (currentTitle || currentDoi)) {
      papers.push({
        title: currentTitle.trim() || 'Untitled Document',
        abstract: currentAbstract.trim() || undefined,
        authors: currentAuthors.length > 0 ? currentAuthors : ['Unknown Author'],
        doi: currentDoi?.trim() || undefined,
        year: currentYear,
        journal: currentJournal?.trim() || undefined,
        sourceId: searchSourceId,
      });
    }
    currentTitle = '';
    currentAbstract = '';
    currentAuthors.length = 0;
    currentDoi = undefined;
    currentYear = undefined;
    currentJournal = undefined;
    hasContent = false;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Match RIS tag: e.g. "TI  - " or "TI- "
    const tagMatch = line.match(/^([A-Z0-9]{2})\s*-\s*(.*)$/);
    if (tagMatch) {
      const tag = tagMatch[1];
      const val = tagMatch[2].trim();
      hasContent = true;

      switch (tag) {
        case 'TY':
          // TY starts a new record if we already have one
          if (currentTitle || currentDoi) {
            pushCurrent();
          }
          hasContent = true;
          break;
        case 'TI':
        case 'T1':
          currentTitle = currentTitle ? `${currentTitle} ${val}` : val;
          break;
        case 'AB':
        case 'N2':
          currentAbstract = currentAbstract ? `${currentAbstract} ${val}` : val;
          break;
        case 'AU':
        case 'A1':
          if (val) currentAuthors.push(val);
          break;
        case 'DO':
          currentDoi = val;
          break;
        case 'PY':
        case 'Y1': {
          const yearMatch = val.match(/\b(19\d\d|20\d\d)\b/);
          if (yearMatch) {
            currentYear = parseInt(yearMatch[1], 10);
          }
          break;
        }
        case 'JO':
        case 'JF':
        case 'T2':
        case 'JA':
          currentJournal = val;
          break;
        case 'ER':
          pushCurrent();
          break;
      }
    } else if (hasContent && currentAbstract) {
      // Continuation of multiline abstract
      currentAbstract += ` ${trimmed}`;
    }
  }

  // Push trailing record if file ended without ER
  pushCurrent();

  return papers;
}

export function parseBibTex(content: string, searchSourceId?: string): ParsedPaper[] {
  const papers: ParsedPaper[] = [];
  // Split entries by @type{
  const entryRegex = /@\w+\s*\{[^,]+,([\s\S]*?)(?=@\w+\s*\{|$)/g;
  let match: RegExpExecArray | null;

  while ((match = entryRegex.exec(content)) !== null) {
    const body = match[1];

    const getField = (fieldName: string): string | undefined => {
      const regex = new RegExp(`${fieldName}\\s*=\\s*["{]([\\s\\S]*?)["}]\\s*(?:,|$|\\n)`, 'i');
      const res = regex.exec(body);
      return res ? res[1].trim() : undefined;
    };

    const title = getField('title');
    const doi = getField('doi');
    const abstract = getField('abstract');
    const authorStr = getField('author');
    const yearStr = getField('year');
    const journal = getField('journal') || getField('booktitle');

    if (!title && !doi) continue;

    const authors = authorStr
      ? authorStr.split(/\s+and\s+/i).map((a) => a.trim()).filter(Boolean)
      : ['Unknown Author'];

    let year: number | undefined;
    if (yearStr) {
      const yMatch = yearStr.match(/\b(19\d\d|20\d\d)\b/);
      if (yMatch) year = parseInt(yMatch[1], 10);
    }

    papers.push({
      title: title?.replace(/[\r\n]+/g, ' ').trim() || 'Untitled Document',
      abstract: abstract?.replace(/[\r\n]+/g, ' ').trim(),
      authors,
      doi: doi?.trim(),
      year,
      journal: journal?.replace(/[\r\n]+/g, ' ').trim(),
      sourceId: searchSourceId,
    });
  }

  return papers;
}

export function parseCsv(content: string, searchSourceId?: string): ParsedPaper[] {
  const papers: ParsedPaper[] = [];
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return papers;

  const headerLine = lines[0].toLowerCase();
  const headers = headerLine.split(',').map((h) => h.trim().replace(/^["']|["']$/g, ''));

  const titleIdx = headers.findIndex((h) => h.includes('title'));
  const abstractIdx = headers.findIndex((h) => h.includes('abstract'));
  const authorIdx = headers.findIndex((h) => h.includes('author'));
  const doiIdx = headers.findIndex((h) => h === 'doi' || h.includes('doi'));
  const yearIdx = headers.findIndex((h) => h.includes('year') || h.includes('date'));
  const journalIdx = headers.findIndex((h) => h.includes('journal') || h.includes('source') || h.includes('venue'));

  if (titleIdx === -1 && doiIdx === -1) return papers;

  for (let i = 1; i < lines.length; i++) {
    const row = lines[i];
    // Simple CSV parser supporting quotes
    const cells: string[] = [];
    let insideQuotes = false;
    let currentCell = '';

    for (let c = 0; c < row.length; c++) {
      const char = row[c];
      if (char === '"') {
        insideQuotes = !insideQuotes;
      } else if (char === ',' && !insideQuotes) {
        cells.push(currentCell.trim());
        currentCell = '';
      } else {
        currentCell += char;
      }
    }
    cells.push(currentCell.trim());

    const title = titleIdx !== -1 && cells[titleIdx] ? cells[titleIdx].replace(/^["']|["']$/g, '').trim() : '';
    const doi = doiIdx !== -1 && cells[doiIdx] ? cells[doiIdx].replace(/^["']|["']$/g, '').trim() : undefined;
    const abstract = abstractIdx !== -1 && cells[abstractIdx] ? cells[abstractIdx].replace(/^["']|["']$/g, '').trim() : undefined;
    const authorStr = authorIdx !== -1 && cells[authorIdx] ? cells[authorIdx].replace(/^["']|["']$/g, '').trim() : '';
    const yearStr = yearIdx !== -1 && cells[yearIdx] ? cells[yearIdx].replace(/^["']|["']$/g, '').trim() : '';
    const journal = journalIdx !== -1 && cells[journalIdx] ? cells[journalIdx].replace(/^["']|["']$/g, '').trim() : undefined;

    if (!title && !doi) continue;

    const authors = authorStr
      ? authorStr.split(/[;,]/).map((a) => a.trim().replace(/^["']|["']$/g, '')).filter(Boolean)
      : ['Unknown Author'];

    let year: number | undefined;
    if (yearStr) {
      const yMatch = yearStr.match(/\b(19\d\d|20\d\d)\b/);
      if (yMatch) year = parseInt(yMatch[1], 10);
    }

    papers.push({
      title: title || 'Untitled Document',
      abstract,
      authors,
      doi,
      year,
      journal,
      sourceId: searchSourceId,
    });
  }

  return papers;
}
