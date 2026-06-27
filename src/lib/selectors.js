export const SELECTORS = {
  listWindow: '.NotesView-ScrollWindow',
  noteRow: '.focus-NotesView-Note',
  noteTitle: '.focus-NotesView-Note-noteTitle.qa-title',
  notesCount: 'div.qa-notesCount',
  editorFrame: '#mceu_1 iframe',
  editorBody: 'body#tinymce',
};

export function parseTotalCountFromDomText(text) {
  if (!text) {
    return 0;
  }
  const cleaned = String(text).replace(/,/g, '').trim();
  const match = cleaned.match(/(\d+)/);
  return match ? Number(match[1]) : 0;
}

export function noteKeyFromTitle(title, positionMarker, topOffset) {
  const safeTitle = String(title || 'untitled')
    .replace(/\s+/g, ' ')
    .trim();
  const marker = Number.isFinite(Number(positionMarker)) ? String(positionMarker) : '0';
  const top = Number.isFinite(Number(topOffset)) ? String(Math.round(topOffset)) : '0';
  return `${safeTitle}|||${marker}|||${top}`;
}
