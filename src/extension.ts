import St from 'gi://St';
import GObject from 'gi://GObject';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

function makeDirectoryAsync(file: Gio.File): Promise<void> {
  return new Promise((resolve, reject) => {
    file.make_directory_async(GLib.PRIORITY_DEFAULT, null, (_f, res) => {
      try {
        file.make_directory_finish(res);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  });
}

async function makeDirectoryWithParentsAsync(file: Gio.File): Promise<void> {
  try {
    await makeDirectoryAsync(file);
  } catch (err: any) {
    if (err.code === Gio.IOErrorEnum.EXISTS) {
      return;
    }
    if (err.code === Gio.IOErrorEnum.NOT_FOUND) {
      const parent = file.get_parent();
      if (!parent) {
        throw err;
      }
      await makeDirectoryWithParentsAsync(parent);
      try {
        await makeDirectoryAsync(file);
      } catch (err2: any) {
        if ((err2 as any).code !== Gio.IOErrorEnum.EXISTS) {
          throw err2;
        }
      }
      return;
    }
    throw err;
  }
}

function loadFileContentsAsync(file: Gio.File): Promise<[boolean, Uint8Array, string]> {
  return new Promise((resolve, reject) => {
    file.load_contents_async(null, (_f, res) => {
      try {
        resolve(file.load_contents_finish(res));
      } catch (err) {
        reject(err);
      }
    });
  });
}

function createFileAsync(file: Gio.File): Promise<void> {
  return new Promise((resolve, reject) => {
    file.create_async(Gio.FileCreateFlags.NONE, GLib.PRIORITY_DEFAULT, null, (_f, res) => {
      try {
        const stream = file.create_finish(res);
        stream.close(null);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  });
}

function logError(msg: string, err?: any): void {
  console.error(msg, err);
}

interface TodoBlock {
  taskIndex: number;
  startLine: number;
  endLine: number;
  rawText: string;
}

interface TodoTask {
  originalIndex: number;
  rawLine: string;
  editableText: string;
  isCompleted: boolean;
  text: string;
  notes: string;
  projects: string[];
  priority: string | null;
  dueDate: string | null;
}

interface DueBadgeInfo {
  label: string;
  styleClass: string;
}

function countBraceDelta(line: string): number {
  let delta = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && i + 1 < line.length) {
      i++;
      continue;
    }
    if (ch === '{') {
      delta++;
    } else if (ch === '}') {
      delta--;
    }
  }
  return delta;
}

const NOTE_INDENT = '    ';

function isIndentedNoteLine(rawLine: string): boolean {
  return /^[\t ]+\S/.test(rawLine);
}

function splitTodoBlocks(rawLines: string[]): TodoBlock[] {
  const blocks: TodoBlock[] = [];
  let startLine = -1;
  let blockLines: string[] = [];
  let lastContentEndLine = -1;
  let pendingBlankLines: string[] = [];
  let braceDepth = 0;

  const flushBlock = () => {
    if (startLine === -1 || blockLines.length === 0) return;
    blocks.push({
      taskIndex: blocks.length,
      startLine,
      endLine: lastContentEndLine,
      rawText: blockLines.join('\n').trim(),
    });
    startLine = -1;
    blockLines = [];
    lastContentEndLine = -1;
    pendingBlankLines = [];
    braceDepth = 0;
  };

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i].replace(/\r$/, '');
    const trimmed = rawLine.trim();

    if (startLine === -1) {
      if (trimmed.length === 0) continue;
      startLine = i;
      blockLines = [rawLine];
      lastContentEndLine = i;
      pendingBlankLines = [];
      braceDepth = Math.max(0, countBraceDelta(rawLine));
      continue;
    }

    if (braceDepth > 0) {
      blockLines.push(rawLine);
      if (trimmed.length > 0) {
        lastContentEndLine = i;
      }
      braceDepth = Math.max(0, braceDepth + countBraceDelta(rawLine));
      continue;
    }

    if (trimmed.length === 0) {
      pendingBlankLines.push(rawLine);
      continue;
    }

    if (isIndentedNoteLine(rawLine)) {
      if (pendingBlankLines.length > 0) {
        blockLines.push(...pendingBlankLines);
        pendingBlankLines = [];
      }
      blockLines.push(rawLine);
      lastContentEndLine = i;
      continue;
    }

    flushBlock();
    startLine = i;
    blockLines = [rawLine];
    lastContentEndLine = i;
    braceDepth = Math.max(0, countBraceDelta(rawLine));
  }

  flushBlock();
  return blocks;
}

function unindentNoteLines(rawNote: string): string {
  const lines = rawNote.replace(/\r\n/g, '\n').split('\n');
  while (lines.length > 0 && lines[0].trim().length === 0) {
    lines.shift();
  }
  while (lines.length > 0 && lines[lines.length - 1].trim().length === 0) {
    lines.pop();
  }
  if (lines.length === 0) return '';

  let minIndent = Infinity;
  for (const line of lines) {
    if (line.trim().length === 0) continue;
    const match = line.match(/^[\t ]*/);
    const indentLen = match ? match[0].length : 0;
    if (indentLen < minIndent) {
      minIndent = indentLen;
    }
  }
  if (!Number.isFinite(minIndent) || minIndent <= 0) {
    return lines.map((l) => l.trimEnd()).join('\n');
  }
  return lines
    .map((l) => (l.trim().length === 0 ? '' : l.slice(minIndent).trimEnd()))
    .join('\n');
}

interface ExtractedTaskParts {
  outsideText: string;
  noteText: string;
  usedBraces: boolean;
}

function extractBraceNote(rawTaskText: string): ExtractedTaskParts {
  let openIdx = -1;
  for (let i = 0; i < rawTaskText.length; i++) {
    const ch = rawTaskText[i];
    if (ch === '\\' && i + 1 < rawTaskText.length) {
      i++;
      continue;
    }
    if (ch === '{') {
      openIdx = i;
      break;
    }
  }

  if (openIdx === -1) {
    return {
      outsideText: rawTaskText,
      noteText: '',
      usedBraces: false,
    };
  }

  let depth = 0;
  let closeIdx = -1;
  for (let i = openIdx; i < rawTaskText.length; i++) {
    const ch = rawTaskText[i];
    if (ch === '\\' && i + 1 < rawTaskText.length) {
      i++;
      continue;
    }
    if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        closeIdx = i;
        break;
      }
    }
  }

  const before = rawTaskText.slice(0, openIdx).trim();
  const rawInside =
    closeIdx !== -1
      ? rawTaskText.slice(openIdx + 1, closeIdx)
      : rawTaskText.slice(openIdx + 1);
  const after = closeIdx !== -1 ? rawTaskText.slice(closeIdx + 1).trim() : '';

  const outsideParts: string[] = [];
  if (before.length > 0) outsideParts.push(before);
  if (after.length > 0) outsideParts.push(after);

  const noteText = rawInside.includes('\n') ? unindentNoteLines(rawInside) : rawInside.trim();

  return {
    outsideText: outsideParts.join(' '),
    noteText,
    usedBraces: true,
  };
}

function splitTaskNote(rawTaskText: string): ExtractedTaskParts {
  const lines = rawTaskText.replace(/\r\n/g, '\n').split('\n');
  const line0BraceDelta = countBraceDelta(lines[0]);

  if (lines.length > 1 && line0BraceDelta === 0) {
    return {
      outsideText: lines[0].trim(),
      noteText: unindentNoteLines(lines.slice(1).join('\n')),
      usedBraces: false,
    };
  }

  const braceExtracted = extractBraceNote(rawTaskText);
  if (braceExtracted.usedBraces) {
    return braceExtracted;
  }

  const expanded = rawTaskText.replace(/\\n/g, '\n');
  if (expanded.includes('\n')) {
    const expLines = expanded.split('\n');
    return {
      outsideText: expLines[0].trim(),
      noteText: unindentNoteLines(expLines.slice(1).join('\n')),
      usedBraces: false,
    };
  }

  return {
    outsideText: rawTaskText,
    noteText: '',
    usedBraces: false,
  };
}

function serializeTaskText(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (normalized.length === 0) return '';

  const expanded = normalized.replace(/\\n/g, '\n');
  const lines = expanded.split('\n');
  if (lines.length <= 1) {
    return expanded.trim();
  }

  const mainLine = lines[0].trim();
  const cleanNote = unindentNoteLines(lines.slice(1).join('\n'));
  if (cleanNote.length === 0) {
    return mainLine;
  }

  const indentedNotes = cleanNote
    .split('\n')
    .map((l) => (l.length > 0 ? `${NOTE_INDENT}${l}` : ''))
    .join('\n');

  return mainLine.length > 0 ? `${mainLine}\n${indentedNotes}` : cleanNote;
}

function formatDueDateBadge(dueToken: string, isCompleted: boolean): DueBadgeInfo {
  const lower = dueToken.toLowerCase();
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  let target: Date | null = null;
  if (lower === 'today') {
    target = today;
  } else if (lower === 'tomorrow') {
    target = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  } else {
    const isoMatch = dueToken.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    const dmyMatch = dueToken.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (isoMatch) {
      const y = parseInt(isoMatch[1], 10);
      const m = parseInt(isoMatch[2], 10);
      const d = parseInt(isoMatch[3], 10);
      const cand = new Date(y, m - 1, d);
      if (cand.getFullYear() === y && cand.getMonth() === m - 1 && cand.getDate() === d) {
        target = cand;
      }
    } else if (dmyMatch) {
      let p1 = parseInt(dmyMatch[1], 10);
      let p2 = parseInt(dmyMatch[2], 10);
      const y = parseInt(dmyMatch[3], 10);
      if (p2 > 12 && p1 <= 12) {
        [p1, p2] = [p2, p1]; // MM/DD/YYYY
      }
      const cand = new Date(y, p2 - 1, p1);
      if (cand.getFullYear() === y && cand.getMonth() === p2 - 1 && cand.getDate() === p1) {
        target = cand;
      }
    }
  }

  if (!target) {
    return { label: `Due · ${dueToken}`, styleClass: 'todo-due-upcoming' };
  }

  const year = target.getFullYear();
  const month = target.getMonth() + 1;
  const day = target.getDate();
  const diffDays = Math.round((target.getTime() - today.getTime()) / 86400000);

  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const shortDate =
    year === today.getFullYear()
      ? `${monthNames[month - 1]} ${day}`
      : `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  if (!isCompleted && diffDays < 0) {
    return { label: `Overdue · ${shortDate}`, styleClass: 'todo-due-overdue' };
  }
  if (!isCompleted && diffDays === 0) {
    return { label: 'Today', styleClass: 'todo-due-today' };
  }
  if (!isCompleted && diffDays === 1) {
    return { label: 'Tomorrow', styleClass: 'todo-due-soon' };
  }
  if (!isCompleted && diffDays <= 7) {
    return { label: `${diffDays}d · ${shortDate}`, styleClass: 'todo-due-soon' };
  }
  return { label: shortDate, styleClass: 'todo-due-upcoming' };
}

function getProjectIcon(projectName: string, customIconsJson?: string): string {
  if (customIconsJson) {
    try {
      const customMap = JSON.parse(customIconsJson);
      if (customMap[projectName]) {
        return customMap[projectName];
      }
      if (projectName === '__all__' && (customMap['All Tasks'] || customMap['__all__'])) {
        return customMap['All Tasks'] || customMap['__all__'];
      }
      if (projectName === '__inbox__' && (customMap['Inbox'] || customMap['__inbox__'])) {
        return customMap['Inbox'] || customMap['__inbox__'];
      }
    } catch (e) {
      // Ignore JSON parse error
    }
  }

  const lower = projectName.toLowerCase();
  if (lower === '__all__' || lower === 'all tasks') return 'view-list-symbolic';
  if (lower === '__inbox__' || lower === 'inbox') return 'folder-download-symbolic';

  if (lower.includes('work') || lower.includes('job') || lower.includes('office') || lower.includes('biz')) {
    return 'applications-engineering-symbolic';
  }
  if (lower.includes('home') || lower.includes('house') || lower.includes('family')) {
    return 'user-home-symbolic';
  }
  if (lower.includes('code') || lower.includes('dev') || lower.includes('git') || lower.includes('bug') || lower.includes('tech') || lower.includes('script')) {
    return 'preferences-system-symbolic';
  }
  if (lower.includes('personal') || lower.includes('life') || lower.includes('self') || lower.includes('me')) {
    return 'user-bookmarks-symbolic';
  }
  if (lower.includes('music') || lower.includes('song') || lower.includes('audio') || lower.includes('sound')) {
    return 'folder-music-symbolic';
  }
  if (lower.includes('photo') || lower.includes('pic') || lower.includes('image') || lower.includes('art')) {
    return 'folder-pictures-symbolic';
  }
  if (lower.includes('video') || lower.includes('movie') || lower.includes('film')) {
    return 'folder-videos-symbolic';
  }
  if (lower.includes('shop') || lower.includes('buy') || lower.includes('grocer') || lower.includes('store') || lower.includes('market')) {
    return 'package-x-generic-symbolic';
  }
  if (lower.includes('study') || lower.includes('school') || lower.includes('learn') || lower.includes('book') || lower.includes('read') || lower.includes('doc')) {
    return 'folder-documents-symbolic';
  }
  if (lower.includes('call') || lower.includes('talk') || lower.includes('chat') || lower.includes('meet') || lower.includes('msg')) {
    return 'chat-message-new-symbolic';
  }
  if (lower.includes('fav') || lower.includes('star') || lower.includes('top') || lower.includes('priority') || lower.includes('goal')) {
    return 'starred-symbolic';
  }
  if (lower.includes('money') || lower.includes('finance') || lower.includes('tax') || lower.includes('pay') || lower.includes('bank') || lower.includes('calc')) {
    return 'x-office-spreadsheet-symbolic';
  }
  if (lower.includes('trip') || lower.includes('travel') || lower.includes('vacation') || lower.includes('tour') || lower.includes('place')) {
    return 'find-location-symbolic';
  }
  if (lower.includes('health') || lower.includes('fit') || lower.includes('gym') || lower.includes('sport') || lower.includes('sun')) {
    return 'weather-clear-symbolic';
  }
  if (lower.includes('time') || lower.includes('plan') || lower.includes('sched') || lower.includes('cal') || lower.includes('date')) {
    return 'x-office-calendar-symbolic';
  }
  if (lower.includes('alarm') || lower.includes('remind') || lower.includes('bell')) {
    return 'alarm-symbolic';
  }
  if (lower.includes('edit') || lower.includes('write') || lower.includes('note') || lower.includes('draft') || lower.includes('todo')) {
    return 'document-edit-symbolic';
  }
  if (lower.includes('draw') || lower.includes('paint') || lower.includes('sketch')) {
    return 'x-office-drawing-symbolic';
  }
  if (lower.includes('pres') || lower.includes('slide') || lower.includes('pitch')) {
    return 'x-office-presentation-symbolic';
  }
  if (lower.includes('contact') || lower.includes('people') || lower.includes('team')) {
    return 'x-office-address-book-symbolic';
  }
  if (lower.includes('web') || lower.includes('net') || lower.includes('online') || lower.includes('site')) {
    return 'web-browser-symbolic';
  }

  const iconPool = [
    'folder-documents-symbolic',
    'folder-download-symbolic',
    'folder-music-symbolic',
    'folder-pictures-symbolic',
    'folder-videos-symbolic',
    'folder-symbolic',
    'user-home-symbolic',
    'starred-symbolic',
    'bookmark-new-symbolic',
    'task-due-symbolic',
    'document-edit-symbolic',
    'x-office-calendar-symbolic',
    'x-office-spreadsheet-symbolic',
    'x-office-drawing-symbolic',
    'x-office-presentation-symbolic',
    'x-office-address-book-symbolic',
    'preferences-system-symbolic',
    'applications-engineering-symbolic',
    'web-browser-symbolic',
    'chat-message-new-symbolic',
    'camera-photo-symbolic',
    'weather-clear-symbolic',
    'alarm-symbolic',
    'find-location-symbolic',
    'user-bookmarks-symbolic',
    'package-x-generic-symbolic',
  ];

  let hash = 0;
  for (let i = 0; i < projectName.length; i++) {
    hash = (hash << 5) - hash + projectName.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % iconPool.length;
  return iconPool[index];
}

function parseTodoTasks(
  blocks: TodoBlock[],
  stripProjectTags: boolean = true,
  stripBadges: boolean = true,
): TodoTask[] {
  const tasks: TodoTask[] = [];
  blocks.forEach((block) => {
    const trimmed = block.rawText.trim();
    if (trimmed.length === 0) return;
    const isCompleted = trimmed.startsWith('x ');
    const rawTaskText = isCompleted ? trimmed.slice(2).trimStart() : trimmed;
    const extracted = splitTaskNote(rawTaskText);
    const sourceForMeta = extracted.outsideText;

    // Extract priority (A)-(Z) only from trailing end (allowing trailing #tag/due:) or start of task.
    // Ignore parenthesized letters in the middle of prose (e.g. "add (C) this" or "option (A) to (B)").
    const trailingPriorityRegex =
      /(?:^|\s)\(([A-Z])\)(?=(?:\s+(?:due:[^\s]+|[#+][A-Za-z0-9_\-]+))*\s*$)/;
    const startPriorityRegex = /^\(([A-Z])\)(?=\s|$)/;

    const trailingMatch = trailingPriorityRegex.exec(sourceForMeta);
    const startMatch = !trailingMatch ? startPriorityRegex.exec(sourceForMeta) : null;
    const activePriorityMatch = trailingMatch || startMatch;
    const priority = activePriorityMatch ? activePriorityMatch[1] : null;

    // Extract due:<value> token (e.g., due:2026-11-30, due:today, due:30/11/2026)
    const dueMatch = sourceForMeta.match(/(?:^|\s)due:([^\s]+)(?=\s|$)/i);
    const dueDate = dueMatch ? dueMatch[1] : null;

    // Extract true project tags matching both #Project and +Project
    // Avoid escaped /#Tag, \+Tag, etc. and avoid standalone # or + (e.g. 2 + 3, #1)
    const projects: string[] = [];
    const projectRegex = /(?:^|\s)(?<![\\/])[#+]([A-Za-z0-9_\-]+)/g;
    let match;
    while ((match = projectRegex.exec(sourceForMeta)) !== null) {
      const proj = match[1];
      if (proj && !projects.includes(proj)) {
        projects.push(proj);
      }
    }

    let displaySource = sourceForMeta;
    if (stripBadges) {
      if (activePriorityMatch && activePriorityMatch.index !== undefined) {
        const token = `(${activePriorityMatch[1]})`;
        const idx = activePriorityMatch.index;
        const tokenOffset = activePriorityMatch[0].indexOf(token);
        const removeStart = idx + tokenOffset;
        displaySource =
          displaySource.slice(0, removeStart) + displaySource.slice(removeStart + token.length);
      }
      displaySource = displaySource.replace(/(^|\s)due:[^\s]+(?=\s|$)/i, '$1');
    }
    if (stripProjectTags) {
      // Remove true project tags (#Project and +Project) from the display text
      displaySource = displaySource.replace(/(^|\s)(?<![\\/])[#+]([A-Za-z0-9_\-]+)/g, '$1');
    }
    // Unescape any /\#, \+, \{, or \} to literal characters
    displaySource = displaySource
      .replace(/(^|\s)[\\/]([#+])([A-Za-z0-9_\-]+)/g, '$1$2$3')
      .replace(/\\([{}])/g, '$1');

    let mainText = displaySource
      .split('\n')
      .map((part) => part.replace(/[^\S\n]+/g, ' ').trim())
      .filter((part) => part.length > 0)
      .join(' ');
    const notesText = extracted.usedBraces
      ? extracted.noteText.replace(/\\([{}])/g, '$1')
      : extracted.noteText;
    const editableMain = sourceForMeta
      .split('\n')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .join(' ');
    if (mainText.length === 0 && notesText.length === 0) {
      mainText = editableMain || rawTaskText;
    }
    const editableText =
      notesText.length > 0
        ? editableMain.length > 0
          ? `${editableMain}\n${notesText}`
          : notesText
        : editableMain || rawTaskText;

    tasks.push({
      originalIndex: block.taskIndex,
      rawLine: trimmed,
      editableText,
      isCompleted,
      text: mainText,
      notes: notesText,
      projects,
      priority,
      dueDate,
    });
  });
  return tasks;
}

const TodoWidget = GObject.registerClass(
  class TodoWidget extends St.BoxLayout {
    private _settings: any;
    private _onTemporaryElevate?: (elevate: boolean) => void;
    private _intervalId: number | null = null;
    private _fileMonitor: Gio.FileMonitor | null = null;
    private _filePath: string = '';
    private _suppressReloadUntil: number = 0;
    private _destroyed: boolean = false;

    // Drag widget state
    private _dragging = false;
    private _dragX = 0;
    private _dragY = 0;

    // Project selection & editing & task drag state
    private _selectedProject: string = '__all__';
    private _parsedTasks: TodoTask[] = [];
    private _latestFileText: string | null = null;
    private _pendingWrites: number = 0;
    private _writeChain: Promise<void> = Promise.resolve();
    private _activeToggleAnimations: number = 0;
    private _pendingToggleIndices: Set<number> = new Set();
    private _editingTaskIndex: number | null = null;
    private _pendingRefresh = false;
    private _recentlyAddedTask: string | null = null;
    private _lastTaskClickTime = 0;
    private _lastTaskClickIndex: number | null = null;
    private _expandedNotes: Set<number> = new Set();

    // Task drag-to-reorder state
    private _taskDragState: {
      fromOriginalIndex: number;
      fromFilteredIndex: number;
      rowActor: St.BoxLayout;
      dragGhost: St.Label;
      dropIndicator: St.Widget;
      eventActor: Clutter.Actor;
      grab: any;
      targetSlot: number;
      rows: { actor: St.BoxLayout; task: TodoTask }[];
    } | null = null;

    // Tooltip state
    private _tooltipLabel: St.Label | null = null;
    private _tooltipTimeoutId: number | null = null;

    // Shortcut modal state
    private _shortcutGrab: any = null;
    private _stageCapturedId: number = 0;
    private _isElevatedForShortcut = false;

    // UI elements
    private _headerBox!: St.BoxLayout;
    private _titleLabel!: St.Label;
    private _addIcon!: St.Icon;
    private _openIcon!: St.Icon;
    private _clearIcon!: St.Icon;
    private _lockButtonIcon!: St.Icon;

    private _bodyBox!: St.BoxLayout;
    private _sidebarBox!: St.BoxLayout;
    private _sidebarTitle!: St.Label;
    private _projectsScrollView!: St.ScrollView;
    private _projectsBox!: St.BoxLayout;
    private _separator!: St.Widget;
    private _mainContentBox!: St.BoxLayout;

    private _tasksScrollView!: St.ScrollView;
    private _tasksBox!: St.BoxLayout;
    private _addBox!: St.BoxLayout;
    private _addEntry!: St.Entry;

    constructor(settings: any, onTemporaryElevate?: (elevate: boolean) => void) {
      super({
        style_class: 'todo-widget-container',
        orientation: Clutter.Orientation.VERTICAL,
        reactive: true,
        can_focus: true,
      });

      this._settings = settings;
      this._onTemporaryElevate = onTemporaryElevate;

      this._buildUI();
      this._connectSettings();
      this._updatePosition();

      // Initial file setup and monitor
      this._updateFilePath();
      this._updateTodoList();
      this._startUpdates();
    }

    private _buildUI(): void {
      // Connect drag-and-drop event handlers
      this.connect('button-press-event', (actor, event) => this._onButtonPress(event));
      this.connect('motion-event', (actor, event) => this._onMotion(event));
      this.connect('button-release-event', (actor, event) => this._onButtonRelease(event));

      // Header Box
      this._headerBox = new St.BoxLayout({
        style_class: 'todo-header',
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
      });

      this._titleLabel = new St.Label({
        text: 'TODO LIST',
        style_class: 'todo-title',
        y_align: Clutter.ActorAlign.CENTER,
        x_expand: true,
      });
      this._headerBox.add_child(this._titleLabel);

      // Add task toggle button
      this._addIcon = new St.Icon({
        icon_name: 'list-add-symbolic',
        icon_size: 14,
      });
      const addButton = new St.Button({
        style_class: 'todo-header-button',
        reactive: true,
        can_focus: true,
        child: this._addIcon,
      });
      addButton.connect('clicked', () => {
        this._toggleAddBox();
      });
      this._scheduleTooltip(addButton, () => 'Add Task');
      this._headerBox.add_child(addButton);

      // Open file button
      this._openIcon = new St.Icon({
        icon_name: 'document-open-symbolic',
        icon_size: 14,
      });
      const openButton = new St.Button({
        style_class: 'todo-header-button',
        reactive: true,
        can_focus: true,
        child: this._openIcon,
      });
      openButton.connect('clicked', () => {
        if (this._shortcutGrab) {
          this._toggleAddBox(false);
        }
        this._openTodoFile();
      });
      this._scheduleTooltip(openButton, () => 'Open Todo File');
      this._headerBox.add_child(openButton);

      // Clear completed tasks button
      this._clearIcon = new St.Icon({
        icon_name: 'edit-clear-symbolic',
        icon_size: 14,
      });
      const clearButton = new St.Button({
        style_class: 'todo-header-button',
        reactive: true,
        can_focus: true,
        child: this._clearIcon,
      });
      clearButton.connect('clicked', () => {
        const wasEditing = this._editingTaskIndex !== null;
        this._editingTaskIndex = null;
        this._flushPendingToggles();
        this._clearCompletedTasks().then((cleared) => {
          if (!cleared && wasEditing) {
            this._renderTasks();
          }
        });
      });
      this._scheduleTooltip(clearButton, () => 'Clear Completed Tasks');
      this._headerBox.add_child(clearButton);

      // Lock position toggle button
      const lockButton = new St.Button({
        style_class: 'todo-header-button',
        reactive: true,
        can_focus: true,
      });
      const isLocked = this._settings.get_boolean('lock-position');
      this._lockButtonIcon = new St.Icon({
        icon_name: isLocked ? 'changes-prevent-symbolic' : 'changes-allow-symbolic',
        icon_size: 14,
      });
      lockButton.set_child(this._lockButtonIcon);
      lockButton.connect('clicked', () => {
        const nextState = !this._settings.get_boolean('lock-position');
        this._settings.set_boolean('lock-position', nextState);
      });
      this._scheduleTooltip(lockButton, () =>
        this._settings.get_boolean('lock-position') ? 'Unlock Widget Position' : 'Lock Widget Position',
      );
      this._headerBox.add_child(lockButton);

      this.add_child(this._headerBox);

      // Body container (2-column layout: Sidebar + Tasks)
      this._bodyBox = new St.BoxLayout({
        style_class: 'todo-body',
        orientation: Clutter.Orientation.HORIZONTAL,
        x_expand: true,
        y_expand: true,
      });

      // Left Sidebar for Projects
      this._sidebarBox = new St.BoxLayout({
        style_class: 'todo-sidebar',
        orientation: Clutter.Orientation.VERTICAL,
      });

      this._sidebarTitle = new St.Label({
        text: 'PROJECTS',
        style_class: 'todo-sidebar-title',
      });
      this._sidebarBox.add_child(this._sidebarTitle);

      this._projectsScrollView = new St.ScrollView({
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
        x_expand: true,
        y_expand: true,
      });
      this._projectsScrollView.set_style('max-height: 300px;');

      this._projectsBox = new St.BoxLayout({
        style_class: 'todo-projects-list',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
      });
      this._projectsScrollView.set_child(this._projectsBox);
      this._sidebarBox.add_child(this._projectsScrollView);

      this._bodyBox.add_child(this._sidebarBox);

      // Vertical Separator
      this._separator = new St.Widget({
        style_class: 'todo-sidebar-separator',
        y_expand: true,
      });
      this._bodyBox.add_child(this._separator);

      // Right Main Content for Tasks
      this._mainContentBox = new St.BoxLayout({
        style_class: 'todo-main-content',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        y_expand: true,
      });

      // ScrollView for tasks
      this._tasksScrollView = new St.ScrollView({
        hscrollbar_policy: St.PolicyType.NEVER,
        vscrollbar_policy: St.PolicyType.AUTOMATIC,
        x_expand: true,
        y_expand: true,
      });
      this._tasksScrollView.set_style('max-height: 300px;');

      this._tasksBox = new St.BoxLayout({
        style_class: 'todo-tasks-list',
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
      });
      this._tasksScrollView.set_child(this._tasksBox);
      this._mainContentBox.add_child(this._tasksScrollView);

      // Add Task Box (collapsed by default)
      this._addBox = new St.BoxLayout({
        orientation: Clutter.Orientation.VERTICAL,
        x_expand: true,
        visible: false,
      });

      this._addEntry = new St.Entry({
        style_class: 'todo-add-entry',
        hint_text: 'Add a task… (Shift+Enter for note)',
        x_expand: true,
        reactive: true,
        can_focus: true,
      });

      this._configureTaskEntry(
        this._addEntry,
        (rawText) => {
          const serialized = serializeTaskText(rawText);
          if (serialized.length >= 1) {
            this._addTask(serialized);
            this._addEntry.set_text('');
            if (this._shortcutGrab) {
              this._toggleAddBox(false);
            }
          } else {
            this._toggleAddBox(false);
          }
        },
        () => {
          this._toggleAddBox(false);
        },
      );
      this._addEntry.clutter_text.connect('key-focus-in', () => {
        if (this._editingTaskIndex !== null) {
          this._editingTaskIndex = null;
          this._renderTasks();
        }
      });

      this._addBox.add_child(this._addEntry);
      this._mainContentBox.add_child(this._addBox);

      this._bodyBox.add_child(this._mainContentBox);
      this.add_child(this._bodyBox);

      // Apply style classes and colors based on theme
      this._updateContainerStyle();
    }

    private _connectSettings(): void {
      this._settings.connectObject(
        'changed::position-x', () => this._updatePosition(),
        'changed::position-y', () => this._updatePosition(),
        this
      );

      const styleKeys = [
        'theme',
        'background-color',
        'border-color',
        'text-color',
        'header-color',
        'border-radius',
        'padding-horizontal',
        'padding-vertical',
        'label-font-size',
        'widget-max-width',
        'wrap-tasks',
        'show-badges',
      ];
      styleKeys.forEach((key) => {
        this._settings.connectObject(`changed::${key}`, () => {
          this._updateContainerStyle();
          this._updateTodoList();
        }, this);
      });

      this._settings.connectObject(
        'changed::todo-file-path', () => {
          this._updateFilePath();
          this._updateTodoList();
        },
        'changed::update-interval', () => {
          this._startUpdates();
        },
        'changed::show-completed', () => {
          this._updateTodoList();
        },
        'changed::completed-behavior', () => {
          this._updateTodoList();
        },
        'changed::lock-position', () => {
          this._updateLockIcon();
        },
        'changed::projects-mode', () => {
          this._updateTodoList();
        },
        'changed::custom-project-icons', () => {
          this._renderProjects();
        },
        this
      );
    }

    private _updateContainerStyle(): void {
      const theme = this._settings.get_string('theme');

      // Clear standard theme class names
      const themes = ['dark', 'light', 'dracula', 'nord', 'gruvbox', 'system'];
      themes.forEach((t) => this.remove_style_class_name(t));

      // Apply current theme style class
      this.add_style_class_name(theme);

      // Reset inline styles
      this.set_style('');

      // Custom padding, border-radius & max-width can be overlaid on presets
      const borderRadius = this._settings.get_int('border-radius');
      const padH = this._settings.get_int('padding-horizontal');
      const padV = this._settings.get_int('padding-vertical');
      const maxWidth = this._settings.get_int('widget-max-width') || 420;
      const minWidth = Math.min(270, maxWidth);

      let inlineStyle = `
        border-radius: ${borderRadius}px;
        padding: ${padV}px ${padH}px;
        min-width: ${minWidth}px;
        max-width: ${maxWidth}px;
      `;

      if (theme !== 'system') {
        const bgColor = this._settings.get_string('background-color');
        const borderColor = this._settings.get_string('border-color');
        inlineStyle += `
          background-color: ${bgColor};
          border: 1px solid ${borderColor};
        `;
        if (this._separator) {
          this._separator.set_style(`background-color: ${borderColor};`);
        }
      } else {
        if (this._separator) {
          this._separator.set_style('');
        }
      }

      this.set_style(inlineStyle);
      this._updateHeaderStyle();
    }

    private _updateHeaderStyle(): void {
      const theme = this._settings.get_string('theme');
      const headerColor = this._settings.get_string('header-color');

      const isCustomOrPreset = theme !== 'system';
      const colorStyle = (isCustomOrPreset && headerColor) ? `color: ${headerColor};` : '';

      if (this._titleLabel) {
        this._titleLabel.set_style(colorStyle);
      }
      if (this._sidebarTitle) {
        this._sidebarTitle.set_style(colorStyle ? `${colorStyle} opacity: 0.7;` : '');
      }
      if (this._addIcon) {
        this._addIcon.set_style(colorStyle);
      }
      if (this._openIcon) {
        this._openIcon.set_style(colorStyle);
      }
      if (this._clearIcon) {
        this._clearIcon.set_style(colorStyle);
      }
      if (this._lockButtonIcon) {
        this._lockButtonIcon.set_style(colorStyle);
      }
    }

    private _updateLockIcon(): void {
      if (!this._lockButtonIcon) return;
      const isLocked = this._settings.get_boolean('lock-position');
      this._lockButtonIcon.icon_name = isLocked ? 'changes-prevent-symbolic' : 'changes-allow-symbolic';
    }

    private _updatePosition(): void {
      const monitor = Main.layoutManager.primaryMonitor;
      if (!monitor) return;
      const x = monitor.x + (monitor.width * this._settings.get_double('position-x')) / 100;
      const y = monitor.y + (monitor.height * this._settings.get_double('position-y')) / 100;
      this.set_position(Math.round(x), Math.round(y));
    }

    private _startUpdates(): void {
      this._clearTimer();
      const interval = this._settings.get_int('update-interval');
      if (interval <= 0) return;
      this._intervalId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, interval, () => {
        this._updateTodoList();
        return GLib.SOURCE_CONTINUE;
      });
    }

    private _clearTimer(): void {
      if (this._intervalId !== null) {
        GLib.source_remove(this._intervalId);
        this._intervalId = null;
      }
    }

    private _updateFilePath(): void {
      let path = this._settings.get_string('todo-file-path');
      if (path.startsWith('~/')) {
        path = GLib.get_home_dir() + path.slice(1);
      }
      this._filePath = path;
      this._latestFileText = null;
      this._pendingToggleIndices.clear();
      this._activeToggleAnimations = 0;

      // Reset file monitor
      if (this._fileMonitor) {
        (this._fileMonitor as any).disconnectObject(this);
        this._fileMonitor.cancel();
        this._fileMonitor = null;
      }

      const file = Gio.File.new_for_path(this._filePath);
      const parent = file.get_parent();

      if (parent) {
        makeDirectoryWithParentsAsync(parent)
          .then(() => {
            return createFileAsync(file);
          })
          .then(() => {
            try {
              this._setupFileMonitor(file);
              this._updateTodoList();
            } catch (monitorErr) {
              logError('[TodoWidget] Failed to monitor file:', monitorErr);
            }
          })
          .catch((err: any) => {
            if (err.code !== Gio.IOErrorEnum.EXISTS) {
              logError('[TodoWidget] Failed to initialize file:', err);
            }
            // Even if creation/dir fails (e.g., exists), try setup monitor and load list
            try {
              this._setupFileMonitor(file);
              this._updateTodoList();
            } catch (monitorErr) {
              logError('[TodoWidget] Failed to monitor file:', monitorErr);
            }
          });
      } else {
        try {
          this._setupFileMonitor(file);
          this._updateTodoList();
        } catch (monitorErr) {
          logError('[TodoWidget] Failed to monitor file:', monitorErr);
        }
      }
    }

    private _setupFileMonitor(file: Gio.File): void {
      if (this._fileMonitor) {
        (this._fileMonitor as any).disconnectObject(this);
        this._fileMonitor.cancel();
      }
      this._fileMonitor = file.monitor_file(Gio.FileMonitorFlags.NONE, null);
      (this._fileMonitor as any).connectObject('changed', (mon: any, f: any, otherF: any, eventType: any) => {
        if (
          eventType === Gio.FileMonitorEvent.CHANGES_DONE_HINT ||
          eventType === Gio.FileMonitorEvent.CREATED
        ) {
          if (this._pendingWrites > 0 || GLib.get_monotonic_time() < this._suppressReloadUntil) {
            return;
          }
          this._updateTodoList();
        }
      }, this);
    }

    private _applyTodoText(text: string): void {
      if (this._destroyed) return;
      const blocks = splitTodoBlocks(text.split('\n'));
      const projectsMode = this._settings.get_string('projects-mode') || 'icon';
      const stripProjectTags = projectsMode !== 'off';
      const stripBadges = this._settings.get_boolean('show-badges');
      this._parsedTasks = parseTodoTasks(blocks, stripProjectTags, stripBadges);
      this._renderProjects();
      this._renderTasks();
    }

    private async _updateTodoList(): Promise<void> {
      if (this._destroyed || this._pendingWrites > 0) return;
      if (
        this._editingTaskIndex !== null ||
        this._taskDragState !== null ||
        this._activeToggleAnimations > 0
      ) {
        this._pendingRefresh = true;
        return;
      }
      this._pendingRefresh = false;

      const targetPath = this._filePath;
      try {
        const file = Gio.File.new_for_path(targetPath);
        try {
          const [success, contents] = await loadFileContentsAsync(file);
          if (this._destroyed || this._filePath !== targetPath || this._pendingWrites > 0) return;
          if (
            this._editingTaskIndex !== null ||
            this._taskDragState !== null ||
            this._activeToggleAnimations > 0
          ) {
            this._pendingRefresh = true;
            return;
          }
          if (success) {
            const decoder = new TextDecoder('utf-8');
            const text = decoder.decode(contents);
            this._latestFileText = text;
            this._applyTodoText(text);
          } else {
            this._latestFileText = '';
            this._applyTodoText('');
          }
        } catch (err: any) {
          if (this._destroyed || this._filePath !== targetPath || this._pendingWrites > 0) return;
          if (err.code === Gio.IOErrorEnum.NOT_FOUND) {
            this._latestFileText = null;
            this._applyTodoText('');
          } else {
            logError('[TodoWidget] Error loading contents:', err);
            this._applyTodoText('');
          }
        }
      } catch (err) {
        logError('[TodoWidget] Error updating todo list:', err);
        this._applyTodoText('');
      }
    }

    private _shouldAnimate(): boolean {
      return Boolean(this._settings && this._settings.get_boolean('enable-animations'));
    }

    private _configureTaskEntry(
      entry: St.Entry,
      onSubmit: (text: string) => void,
      onCancel: () => void,
    ): void {
      const clutterText = entry.clutter_text;
      clutterText.single_line_mode = false;
      clutterText.activatable = false;
      clutterText.line_wrap = true;
      clutterText.line_wrap_mode = Pango.WrapMode.WORD_CHAR;

      entry.connect('key-focus-in', () => {
        if (clutterText.get_stage() && global.stage.get_key_focus() !== clutterText) {
          clutterText.grab_key_focus();
        }
      });

      entry.connect('button-press-event', () => {
        if (clutterText.get_stage()) {
          clutterText.grab_key_focus();
        }
        return Clutter.EVENT_PROPAGATE;
      });

      clutterText.connect('key-press-event', (_actor: any, event: any) => {
        const symbol = event.get_key_symbol();
        if (symbol === Clutter.KEY_Escape) {
          onCancel();
          return Clutter.EVENT_STOP;
        }

        if (symbol === Clutter.KEY_Return || symbol === Clutter.KEY_KP_Enter) {
          const state = event.get_state();
          const hasShift = (state & Clutter.ModifierType.SHIFT_MASK) !== 0;
          if (hasShift) {
            if (clutterText.get_selection_bound() !== clutterText.get_cursor_position()) {
              clutterText.delete_selection();
            }
            const pos = clutterText.get_cursor_position();
            clutterText.insert_text('\n', pos);
            return Clutter.EVENT_STOP;
          }

          onSubmit(entry.get_text());
          return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
      });
    }

    private _scheduleTooltip(actor: St.Widget, getText: () => string): void {
      let destroyed = false;
      actor.connect('destroy', () => {
        destroyed = true;
      });
      actor.connect('notify::hover', () => {
        if (destroyed || this._destroyed) return;
        if (actor.hover) {
          if (this._tooltipTimeoutId !== null) {
            GLib.source_remove(this._tooltipTimeoutId);
            this._tooltipTimeoutId = null;
          }
          this._tooltipTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 240, () => {
            this._tooltipTimeoutId = null;
            if (!destroyed && !this._destroyed && this.get_stage() && actor.hover && actor.get_stage()) {
              this._showTooltip(actor, getText());
            }
            return GLib.SOURCE_REMOVE;
          });
        } else {
          this._hideTooltip();
        }
      });
    }

    private _showTooltip(actor: St.Widget, text: string): void {
      if (!text || this._destroyed || !this.get_stage() || !actor.get_stage()) return;
      if (!this._tooltipLabel) {
        this._tooltipLabel = new St.Label({
          style_class: 'todo-tooltip',
          reactive: false,
        });
        Main.layoutManager.uiGroup.add_child(this._tooltipLabel);
      }
      if (!this._tooltipLabel.get_stage()) return;

      this._tooltipLabel.remove_all_transitions();
      this._tooltipLabel.set_text(text);
      this._tooltipLabel.show();

      const [, labelW] = this._tooltipLabel.get_preferred_width(-1);
      const [, labelH] = this._tooltipLabel.get_preferred_height(labelW);
      const [ax, ay] = actor.get_transformed_position();
      const [aw, ah] = actor.get_transformed_size();

      const monitor = Main.layoutManager.findMonitorForActor(this) || Main.layoutManager.primaryMonitor;
      let x = Math.round(ax + (aw - labelW) / 2);
      let y = Math.round(ay - labelH - 6);

      if (monitor) {
        if (y < monitor.y + 4) {
          y = Math.round(ay + ah + 6);
        }
        const minX = monitor.x + 6;
        const maxX = Math.max(minX, monitor.x + monitor.width - labelW - 6);
        x = Math.min(Math.max(x, minX), maxX);
      }

      this._tooltipLabel.set_position(x, y);
      if (this._shouldAnimate()) {
        this._tooltipLabel.opacity = 0;
        this._tooltipLabel.ease({
          opacity: 255,
          duration: 140,
          mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        });
      } else {
        this._tooltipLabel.opacity = 255;
      }
    }

    private _hideTooltip(): void {
      if (this._tooltipTimeoutId !== null) {
        GLib.source_remove(this._tooltipTimeoutId);
        this._tooltipTimeoutId = null;
      }
      if (this._tooltipLabel) {
        this._tooltipLabel.remove_all_transitions();
        this._tooltipLabel.hide();
      }
    }

    private _renderProjects(): void {
      this._hideTooltip();
      this._projectsBox.destroy_all_children();

      const projectsMode = this._settings.get_string('projects-mode') || 'icon';

      if (projectsMode === 'off') {
        if (this._sidebarBox) this._sidebarBox.visible = false;
        if (this._separator) this._separator.visible = false;
        this._selectedProject = '__all__';
        return;
      }

      if (this._sidebarBox) this._sidebarBox.visible = true;
      if (this._separator) this._separator.visible = true;

      const isIconMode = projectsMode === 'icon';
      if (isIconMode) {
        this._sidebarBox.add_style_class_name('icon-mode');
        this._bodyBox.add_style_class_name('icon-mode');
        if (this._sidebarTitle) this._sidebarTitle.visible = false;
        this._sidebarBox.set_style('width: 30px; min-width: 30px; max-width: 30px;');
        this._projectsScrollView.set_style('width: 30px; max-height: 300px;');
      } else {
        this._sidebarBox.remove_style_class_name('icon-mode');
        this._bodyBox.remove_style_class_name('icon-mode');
        if (this._sidebarTitle) this._sidebarTitle.visible = true;
        this._sidebarBox.set_style('');
        this._projectsScrollView.set_style('max-height: 300px;');
      }

      const showIcons = projectsMode === 'icon' || projectsMode === 'both';
      const showText = projectsMode === 'text' || projectsMode === 'both';

      const theme = this._settings.get_string('theme');
      const textColor = this._settings.get_string('text-color');
      const isCustomOrPreset = theme !== 'system';
      const textStyle = (isCustomOrPreset && textColor) ? `color: ${textColor};` : '';

      // Tally active tasks
      const allActiveCount = this._parsedTasks.filter((t) => !t.isCompleted).length;
      const inboxActiveCount = this._parsedTasks.filter((t) => !t.isCompleted && t.projects.length === 0).length;
      const hasInboxTasks = this._parsedTasks.some((t) => t.projects.length === 0);

      // Collect unique projects and active counts
      const projectMap: Map<string, number> = new Map();
      this._parsedTasks.forEach((t) => {
        t.projects.forEach((p) => {
          if (!projectMap.has(p)) {
            projectMap.set(p, 0);
          }
          if (!t.isCompleted) {
            projectMap.set(p, (projectMap.get(p) || 0) + 1);
          }
        });
      });

      const sortedProjects = Array.from(projectMap.keys()).sort((a, b) => a.localeCompare(b));

      const customIconsJson = this._settings.get_string('custom-project-icons') || '{}';

      // Build project items list
      const items: { id: string; name: string; icon: string; count: number }[] = [
        { id: '__all__', name: 'All Tasks', icon: getProjectIcon('__all__', customIconsJson), count: allActiveCount },
      ];

      if (hasInboxTasks || sortedProjects.length > 0) {
        items.push({ id: '__inbox__', name: 'Inbox', icon: getProjectIcon('__inbox__', customIconsJson), count: inboxActiveCount });
      }

      sortedProjects.forEach((p) => {
        items.push({ id: p, name: p, icon: getProjectIcon(p, customIconsJson), count: projectMap.get(p) || 0 });
      });

      // If selected project no longer exists, reset to __all__
      if (!items.some((item) => item.id === this._selectedProject)) {
        this._selectedProject = '__all__';
      }

      items.forEach((item) => {
        const isSelected = item.id === this._selectedProject;
        const btn = new St.Button({
          style_class: isSelected ? 'todo-project-button active' : 'todo-project-button',
          reactive: true,
          can_focus: true,
          x_expand: !isIconMode,
          x_align: isIconMode ? Clutter.ActorAlign.CENTER : Clutter.ActorAlign.FILL,
          y_align: Clutter.ActorAlign.CENTER,
        });

        if (isIconMode) {
          const icon = new St.Icon({
            icon_name: item.icon,
            icon_size: 14,
            style: textStyle,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER,
          });
          btn.set_child(icon);
        } else {
          const row = new St.BoxLayout({
            style_class: 'todo-project-row',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
          });

          if (showIcons) {
            const icon = new St.Icon({
              icon_name: item.icon,
              icon_size: 14,
              style: textStyle,
              y_align: Clutter.ActorAlign.CENTER,
            });
            row.add_child(icon);
          }

          if (showText) {
            const label = new St.Label({
              text: item.name,
              style_class: 'todo-project-label',
              x_expand: true,
              y_align: Clutter.ActorAlign.CENTER,
              style: textStyle,
            });
            row.add_child(label);

            const countLabel = new St.Label({
              text: `${item.count}`,
              style_class: 'todo-project-count',
              y_align: Clutter.ActorAlign.CENTER,
              style: textStyle,
            });
            row.add_child(countLabel);
          }

          btn.set_child(row);
        }

        btn.connect('clicked', () => {
          this._flushPendingToggles();
          this._editingTaskIndex = null;
          this._selectedProject = item.id;
          this._renderProjects();
          this._renderTasks();
        });
        this._scheduleTooltip(btn, () => `${item.name} (${item.count})`);

        this._projectsBox.add_child(btn);
      });
    }

    private _beginEditTask(originalIndex: number): void {
      this._flushPendingToggles();
      if (this._addBox.visible && this._addEntry.get_text().trim().length === 0) {
        this._toggleAddBox(false);
      }
      this._editingTaskIndex = originalIndex;
      this._renderTasks();
    }

    private _cancelEditTask(): void {
      this._editingTaskIndex = null;
      if (this._pendingRefresh) {
        this._updateTodoList();
      } else {
        this._renderTasks();
      }
    }

    private _renderTasks(): void {
      if (this._destroyed) return;
      this._hideTooltip();
      this._tasksBox.destroy_all_children();

      const theme = this._settings.get_string('theme');
      const fontSize = this._settings.get_int('label-font-size');
      const textColor = this._settings.get_string('text-color');
      const showCompleted = this._settings.get_boolean('show-completed');
      const completedBehavior = this._settings.get_string('completed-behavior');
      const wrapTasks = this._settings.get_boolean('wrap-tasks');
      const showBadges = this._settings.get_boolean('show-badges');

      const isCustomOrPreset = theme !== 'system';
      const colorStyle = (isCustomOrPreset && textColor) ? `color: ${textColor};` : '';

      // Filter tasks by active project selection
      let filteredTasks = this._parsedTasks;
      if (this._selectedProject === '__inbox__') {
        filteredTasks = filteredTasks.filter((t) => t.projects.length === 0);
      } else if (this._selectedProject !== '__all__') {
        filteredTasks = filteredTasks.filter((t) => t.projects.includes(this._selectedProject));
      }

      if (!showCompleted) {
        filteredTasks = filteredTasks.filter((t) => !t.isCompleted);
      }

      const renderedRows: { actor: St.BoxLayout; task: TodoTask }[] = [];
      let taskCount = 0;

      filteredTasks.forEach((task, filteredIndex) => {
        const row = new St.BoxLayout({
          style_class: 'todo-task-row',
          orientation: Clutter.Orientation.HORIZONTAL,
          x_expand: true,
          reactive: true,
        });

        const isEditingThis = this._editingTaskIndex === task.originalIndex;

        // Drag handle for reordering
        const dragHandle = new St.Bin({
          style_class: 'todo-drag-handle',
          reactive: true,
          can_focus: false,
          y_align: Clutter.ActorAlign.START,
          child: new St.Icon({
            icon_name: 'list-drag-handle-symbolic',
            icon_size: 12,
            style: colorStyle,
          }),
        });
        dragHandle.connect('button-press-event', (_actor: any, event: any) => {
          if (event.get_button() !== 1 || isEditingThis || this._activeToggleAnimations > 0) {
            return Clutter.EVENT_PROPAGATE;
          }
          const [cx, cy] = event.get_coords();
          this._startTaskDrag(task, filteredIndex, row, renderedRows, cx, cy);
          return Clutter.EVENT_STOP;
        });
        this._scheduleTooltip(dragHandle, () => 'Drag to reorder');
        row.add_child(dragHandle);

        // Checkbox button
        let toggling = false;
        const checkbox = new St.Button({
          style_class: 'todo-checkbox',
          reactive: true,
          can_focus: true,
          y_align: Clutter.ActorAlign.START,
          child: new St.Icon({
            icon_name: task.isCompleted ? 'checkbox-checked-symbolic' : 'checkbox-symbolic',
            icon_size: fontSize + 2,
            style: colorStyle,
          }),
        });

        checkbox.connect('clicked', () => {
          if (toggling) return;
          toggling = true;
          this._editingTaskIndex = null;
          if (this._shouldAnimate()) {
            let rowAlive = true;
            row.connect('destroy', () => {
              rowAlive = false;
            });
            this._activeToggleAnimations++;
            this._pendingToggleIndices.add(task.originalIndex);
            if (completedBehavior === 'delete') {
              (row as any).ease({
                opacity: 0,
                translation_x: 18,
                duration: 140,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                  if (!rowAlive || this._destroyed) return;
                  this._activeToggleAnimations = Math.max(0, this._activeToggleAnimations - 1);
                  if (this._activeToggleAnimations === 0) {
                    this._flushPendingToggles();
                  } else {
                    row.hide();
                  }
                },
              });
            } else {
              row.ease({
                opacity: task.isCompleted ? 255 : 130,
                duration: 140,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                  if (!rowAlive || this._destroyed) return;
                  this._activeToggleAnimations = Math.max(0, this._activeToggleAnimations - 1);
                  if (this._activeToggleAnimations === 0) {
                    this._flushPendingToggles();
                  }
                },
              });
            }
          } else {
            this._toggleTasksCompleted([task.originalIndex]);
          }
        });
        row.add_child(checkbox);

        if (isEditingThis) {
          const editEntry = new St.Entry({
            style_class: 'todo-edit-entry',
            x_expand: true,
            reactive: true,
            can_focus: true,
          });
          let editEntryAlive = true;
          let editBlurTimeoutId: number | null = null;
          let editFocusIdleId: number | null = null;
          const clearEditBlurTimer = () => {
            if (editBlurTimeoutId !== null) {
              GLib.source_remove(editBlurTimeoutId);
              editBlurTimeoutId = null;
            }
          };
          const clearEditFocusIdle = () => {
            if (editFocusIdleId !== null) {
              GLib.source_remove(editFocusIdleId);
              editFocusIdleId = null;
            }
          };
          editEntry.connect('destroy', () => {
            editEntryAlive = false;
            clearEditBlurTimer();
            clearEditFocusIdle();
          });
          editEntry.clutter_text.connect('key-focus-out', () => {
            clearEditBlurTimer();
            editBlurTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 160, () => {
              editBlurTimeoutId = null;
              if (!editEntryAlive || this._editingTaskIndex !== task.originalIndex) {
                return GLib.SOURCE_REMOVE;
              }
              const focusActor = global.stage.get_key_focus();
              const stillFocused =
                focusActor === editEntry || focusActor === editEntry.clutter_text;
              if (!stillFocused) {
                this._cancelEditTask();
              }
              return GLib.SOURCE_REMOVE;
            });
          });
          this._configureTaskEntry(
            editEntry,
            (rawText) => {
              clearEditBlurTimer();
              const serialized = serializeTaskText(rawText);
              this._editingTaskIndex = null;
              if (serialized.length >= 1) {
                this._editTask(task.originalIndex, serialized);
              } else {
                this._renderTasks();
              }
            },
            () => {
              clearEditBlurTimer();
              this._cancelEditTask();
            },
          );
          editEntry.set_text(task.editableText);
          row.add_child(editEntry);

          editFocusIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            editFocusIdleId = null;
            if (editEntryAlive && editEntry.get_stage()) {
              editEntry.clutter_text.grab_key_focus();
            }
            return GLib.SOURCE_REMOVE;
          });
        } else {
          const contentBox = new St.BoxLayout({
            style_class: 'todo-task-content',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            reactive: true,
          });
          contentBox.connect('button-press-event', (_actor: any, event: any) => {
            if (event.get_button() !== 1) {
              return Clutter.EVENT_PROPAGATE;
            }
            const now = GLib.get_monotonic_time();
            const isDoubleClick =
              this._lastTaskClickIndex === task.originalIndex &&
              now - this._lastTaskClickTime <= 450000;
            this._lastTaskClickTime = now;
            this._lastTaskClickIndex = task.originalIndex;

            if (isDoubleClick) {
              this._lastTaskClickTime = 0;
              this._lastTaskClickIndex = null;
              this._beginEditTask(task.originalIndex);
              return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
          });

          const mainLine = new St.BoxLayout({
            style_class: 'todo-task-main-line',
            orientation: Clutter.Orientation.HORIZONTAL,
            x_expand: true,
          });

          if (showBadges && task.priority) {
            const pLower = task.priority.toLowerCase();
            const priorityClass =
              pLower === 'a' || pLower === 'b' || pLower === 'c'
                ? `todo-priority-${pLower}`
                : 'todo-priority-other';
            const priorityBadge = new St.Label({
              text: task.priority,
              style_class: `todo-badge ${priorityClass}`,
              y_align: Clutter.ActorAlign.START,
            });
            mainLine.add_child(priorityBadge);
          }

          const label = new St.Label({
            text: task.text,
            style_class: task.isCompleted ? 'todo-task-text-completed' : 'todo-task-text',
            style: colorStyle
              ? `font-size: ${fontSize}px; ${colorStyle}`
              : `font-size: ${fontSize}px;`,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
          });
          if (wrapTasks) {
            label.clutter_text.line_wrap = true;
            label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
          } else {
            label.clutter_text.line_wrap = false;
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
          }
          mainLine.add_child(label);

          if (showBadges && task.dueDate) {
            const dueInfo = formatDueDateBadge(task.dueDate, task.isCompleted);
            const dueBadge = new St.Label({
              text: dueInfo.label,
              style_class: `todo-badge ${dueInfo.styleClass}`,
              y_align: Clutter.ActorAlign.START,
            });
            mainLine.add_child(dueBadge);
          }

          contentBox.add_child(mainLine);

          if (task.notes.length > 0) {
            const noteSize = Math.max(10, fontSize - 2);
            const noteLines = task.notes.split('\n');
            const isLongNote = noteLines.length > 2 || task.notes.length > 110;
            const isExpanded = !isLongNote || this._expandedNotes.has(task.originalIndex);

            if (isLongNote) {
              const firstNonEmpty = (noteLines.find((l) => l.trim().length > 0) || '').trim();
              const shortPreview =
                firstNonEmpty.length > 36 ? `${firstNonEmpty.slice(0, 36)}…` : firstNonEmpty;
              const summaryMeta =
                noteLines.length > 1
                  ? `${noteLines.length} lines`
                  : `${task.notes.length} chars`;
              const toggleText = isExpanded
                ? `▼ Hide note (${summaryMeta})`
                : `▶ Note (${summaryMeta})${shortPreview ? `: ${shortPreview}` : ''}`;

              const noteToggleBtn = new St.Button({
                label: toggleText,
                style_class: 'todo-note-toggle',
                x_align: Clutter.ActorAlign.START,
              });
              noteToggleBtn.set_style(
                colorStyle
                  ? `font-size: ${Math.max(10, noteSize - 1)}px; ${colorStyle}`
                  : `font-size: ${Math.max(10, noteSize - 1)}px;`,
              );
              noteToggleBtn.connect('clicked', () => {
                if (this._expandedNotes.has(task.originalIndex)) {
                  this._expandedNotes.delete(task.originalIndex);
                } else {
                  this._expandedNotes.add(task.originalIndex);
                }
                this._renderTasks();
              });
              contentBox.add_child(noteToggleBtn);
            }

            if (isExpanded) {
              const noteBox = new St.BoxLayout({
                style_class: 'todo-task-note-box',
                orientation: Clutter.Orientation.VERTICAL,
                x_expand: true,
              });
              const noteLabel = new St.Label({
                text: task.notes,
                style_class: task.isCompleted ? 'todo-task-note-completed' : 'todo-task-note',
                style: colorStyle
                  ? `font-size: ${noteSize}px; ${colorStyle}`
                  : `font-size: ${noteSize}px;`,
                x_expand: true,
              });
              if (wrapTasks) {
                noteLabel.clutter_text.line_wrap = true;
                noteLabel.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
                noteLabel.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
              } else {
                noteLabel.clutter_text.line_wrap = false;
                noteLabel.clutter_text.ellipsize = Pango.EllipsizeMode.END;
              }
              noteBox.add_child(noteLabel);
              contentBox.add_child(noteBox);
            }
          }

          row.add_child(contentBox);

          // Inline edit button
          const editBtn = new St.Button({
            style_class: 'todo-edit-button',
            reactive: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.START,
            child: new St.Icon({
              icon_name: 'document-edit-symbolic',
              icon_size: 13,
              style: colorStyle,
            }),
          });
          editBtn.connect('clicked', () => {
            this._beginEditTask(task.originalIndex);
          });
          this._scheduleTooltip(editBtn, () => 'Edit Task (or double-click)');
          row.add_child(editBtn);
        }

        if (
          this._recentlyAddedTask &&
          task.rawLine.includes(this._recentlyAddedTask) &&
          this._shouldAnimate()
        ) {
          row.opacity = 0;
          row.ease({
            opacity: 255,
            duration: 200,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
          });
        }

        renderedRows.push({ actor: row, task });
        this._tasksBox.add_child(row);
        taskCount++;
      });
      this._recentlyAddedTask = null;

      if (taskCount === 0) {
        const emptyText =
          this._selectedProject === '__all__'
            ? 'No tasks left!'
            : `No tasks in ${this._selectedProject === '__inbox__' ? 'Inbox' : this._selectedProject}!`;
        const emptyLabel = new St.Label({
          text: emptyText,
          style_class: 'todo-task-text-completed',
          style: colorStyle
            ? `font-size: ${fontSize}px; ${colorStyle} margin: 8px 0;`
            : `font-size: ${fontSize}px; margin: 8px 0;`,
          x_expand: true,
          y_align: Clutter.ActorAlign.CENTER,
        });
        this._tasksBox.add_child(emptyLabel);
      }
    }

    private _startTaskDrag(
      task: TodoTask,
      fromFilteredIndex: number,
      rowActor: St.BoxLayout,
      rows: { actor: St.BoxLayout; task: TodoTask }[],
      startX: number,
      startY: number,
    ): void {
      this._endTaskDrag(false);
      this._hideTooltip();
      this._editingTaskIndex = null;

      rowActor.add_style_class_name('dragging');
      const dropIndicator = new St.Widget({
        style_class: 'todo-drop-indicator',
        x_expand: true,
        visible: false,
      });

      const ghostText = task.text.length > 42 ? `${task.text.slice(0, 41)}…` : task.text;
      const dragGhost = new St.Label({
        text: ghostText,
        style_class: 'todo-drag-ghost',
        reactive: false,
      });
      Main.layoutManager.uiGroup.add_child(dragGhost);
      dragGhost.set_position(Math.round(startX + 14), Math.round(startY - 12));

      const eventActor = new Clutter.Actor({ width: 0, height: 0, reactive: true });
      Main.layoutManager.uiGroup.add_child(eventActor);
      const grab = Main.pushModal(eventActor);
      if (!grab) {
        eventActor.destroy();
        dragGhost.destroy();
        rowActor.remove_style_class_name('dragging');
        return;
      }

      this._taskDragState = {
        fromOriginalIndex: task.originalIndex,
        fromFilteredIndex,
        rowActor,
        dragGhost,
        dropIndicator,
        eventActor,
        grab,
        targetSlot: fromFilteredIndex,
        rows,
      };

      this._updateTaskDragIndicator(fromFilteredIndex);

      eventActor.connect('event', (_actor: any, event: any) => {
        const type = event.type();
        if (type === Clutter.EventType.MOTION) {
          const [cursorX, cursorY] = event.get_coords();
          dragGhost.set_position(Math.round(cursorX + 14), Math.round(cursorY - 12));
          const newSlot = this._computeDropSlot(cursorY);
          if (this._taskDragState && newSlot !== this._taskDragState.targetSlot) {
            this._taskDragState.targetSlot = newSlot;
            this._updateTaskDragIndicator(newSlot);
          }
          return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.BUTTON_RELEASE) {
          this._endTaskDrag(true);
          return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape) {
          this._endTaskDrag(false);
          return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
      });
    }

    private _computeDropSlot(cursorY: number): number {
      if (!this._taskDragState) return 0;
      const { rows } = this._taskDragState;
      for (let i = 0; i < rows.length; i++) {
        const [, ry] = rows[i].actor.get_transformed_position();
        const [, rh] = rows[i].actor.get_transformed_size();
        if (cursorY < ry + rh / 2) {
          return i;
        }
      }
      return rows.length;
    }

    private _updateTaskDragIndicator(slot: number): void {
      if (!this._taskDragState) return;
      const { dropIndicator, rows, fromFilteredIndex } = this._taskDragState;
      if (dropIndicator.get_parent() === this._tasksBox) {
        this._tasksBox.remove_child(dropIndicator);
      }

      // Skip showing an indicator immediately above or below the dragged row itself
      if (slot === fromFilteredIndex || slot === fromFilteredIndex + 1) {
        dropIndicator.hide();
        return;
      }

      dropIndicator.show();
      if (slot < rows.length) {
        this._tasksBox.insert_child_below(dropIndicator, rows[slot].actor);
      } else {
        this._tasksBox.add_child(dropIndicator);
      }
    }

    private _endTaskDrag(commit: boolean): void {
      const state = this._taskDragState;
      if (!state) return;
      this._taskDragState = null;

      if (state.grab) {
        Main.popModal(state.grab);
      }
      state.eventActor.destroy();
      state.dragGhost.destroy();

      const { fromOriginalIndex, fromFilteredIndex, targetSlot, rows, rowActor, dropIndicator } =
        state;
      const moved =
        commit && targetSlot !== fromFilteredIndex && targetSlot !== fromFilteredIndex + 1;

      if (moved) {
        if (rowActor.get_parent() === this._tasksBox) {
          this._tasksBox.remove_child(rowActor);
        }
        if (targetSlot < rows.length) {
          this._tasksBox.insert_child_below(rowActor, rows[targetSlot].actor);
        } else {
          this._tasksBox.add_child(rowActor);
        }
      }

      if (dropIndicator.get_parent()) {
        dropIndicator.get_parent()!.remove_child(dropIndicator);
      }
      dropIndicator.destroy();
      rowActor.remove_style_class_name('dragging');

      if (moved) {
        if (targetSlot < rows.length) {
          this._reorderTask(fromOriginalIndex, rows[targetSlot].task.originalIndex, false);
        } else if (rows.length > 0) {
          this._reorderTask(fromOriginalIndex, rows[rows.length - 1].task.originalIndex, true);
        }
        return;
      }

      if (this._pendingRefresh) {
        this._updateTodoList();
      }
    }

    private _toggleAddBox(forceState?: boolean): void {
      const wantOpen = forceState !== undefined ? forceState : !this._addBox.visible;
      if (wantOpen) {
        this._flushPendingToggles();
      }
      if (wantOpen && this._editingTaskIndex !== null) {
        this._editingTaskIndex = null;
        this._renderTasks();
      }
      if (wantOpen === this._addBox.visible) {
        if (wantOpen) {
          this._addEntry.clutter_text.grab_key_focus();
        }
        return;
      }

      this._addBox.remove_all_transitions();
      if (wantOpen) {
        this._addBox.visible = true;
        if (this._shouldAnimate()) {
          this._addBox.opacity = 0;
          this._addBox.translation_y = -6;
          (this._addBox as any).ease({
            opacity: 255,
            translation_y: 0,
            duration: 180,
            mode: Clutter.AnimationMode.EASE_OUT_QUAD,
          });
        } else {
          this._addBox.opacity = 255;
          this._addBox.translation_y = 0;
        }
        this._addEntry.clutter_text.grab_key_focus();
      } else {
        this._releaseShortcutSession();
        if (this._shouldAnimate()) {
          (this._addBox as any).ease({
            opacity: 0,
            translation_y: -6,
            duration: 140,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onComplete: () => {
              this._addBox.visible = false;
              this._addBox.opacity = 255;
              this._addBox.translation_y = 0;
            },
          });
        } else {
          this._addBox.visible = false;
        }
      }
    }

    openAddBoxFromShortcut(): void {
      if (this._addBox.visible && this._shortcutGrab) {
        this._toggleAddBox(false);
        return;
      }

      if (!this._settings.get_boolean('always-on-top') && !this._isElevatedForShortcut) {
        this._isElevatedForShortcut = true;
        this._onTemporaryElevate?.(true);
      }

      this._acquireShortcutGrab();
      this._toggleAddBox(true);
      this._addEntry.clutter_text.grab_key_focus();
    }

    private _acquireShortcutGrab(): void {
      if (this._shortcutGrab) return;
      const grab = Main.pushModal(this);
      if (!grab) return;
      this._shortcutGrab = grab;

      this._stageCapturedId = global.stage.connect('captured-event', (_stage: any, event: any) => {
        if (event.type() !== Clutter.EventType.BUTTON_PRESS) {
          return Clutter.EVENT_PROPAGATE;
        }
        const [ex, ey] = event.get_coords();
        const [wx, wy] = this.get_transformed_position();
        const [ww, wh] = this.get_transformed_size();
        const inside = ex >= wx && ex <= wx + ww && ey >= wy && ey <= wy + wh;
        if (!inside) {
          this._toggleAddBox(false);
          return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
      });
    }

    private _releaseShortcutSession(): void {
      if (this._stageCapturedId) {
        global.stage.disconnect(this._stageCapturedId);
        this._stageCapturedId = 0;
      }
      if (this._shortcutGrab) {
        Main.popModal(this._shortcutGrab);
        this._shortcutGrab = null;
      }
      if (this._isElevatedForShortcut) {
        this._isElevatedForShortcut = false;
        this._onTemporaryElevate?.(false);
      }
    }

    private _openTodoFile(): void {
      try {
        const file = Gio.File.new_for_path(this._filePath);
        Gio.AppInfo.launch_default_for_uri_async(file.get_uri(), null, null, null);
      } catch (err) {
        logError('[TodoWidget] Error launching default editor:', err);
      }
    }

    private _remapExpandedAfterDelete(deletedIndex: number): void {
      const updated = new Set<number>();
      for (const idx of this._expandedNotes) {
        if (idx < deletedIndex) updated.add(idx);
        else if (idx > deletedIndex) updated.add(idx - 1);
      }
      this._expandedNotes = updated;
    }

    private _remapExpandedAfterReorder(fromIdx: number, insertIdx: number): void {
      const updated = new Set<number>();
      for (const idx of this._expandedNotes) {
        if (idx === fromIdx) {
          updated.add(insertIdx);
        } else if (fromIdx < insertIdx) {
          if (idx > fromIdx && idx <= insertIdx) updated.add(idx - 1);
          else updated.add(idx);
        } else {
          if (idx >= insertIdx && idx < fromIdx) updated.add(idx + 1);
          else updated.add(idx);
        }
      }
      this._expandedNotes = updated;
    }

    private _enqueueWrite(content: string): void {
      const targetPath = this._filePath;
      this._pendingWrites++;
      this._suppressReloadUntil = GLib.get_monotonic_time() + 1000000;
      this._writeChain = this._writeChain.then(async () => {
        try {
          if (this._filePath !== targetPath) return;
          this._suppressReloadUntil = GLib.get_monotonic_time() + 1000000;
          await this._writeTodoFile(targetPath, content);
        } catch (err) {
          logError('[TodoWidget] Error writing todo file:', err);
          if (!this._destroyed && this._filePath === targetPath && this._pendingWrites <= 1) {
            this._latestFileText = null;
            this._updateTodoList();
          }
        } finally {
          this._suppressReloadUntil = GLib.get_monotonic_time() + 1000000;
          this._pendingWrites = Math.max(0, this._pendingWrites - 1);
        }
      });
    }

    private _applyMutationLines(
      contents: string,
      mutator: (lines: string[]) => string[] | null,
      skipRender: boolean = false,
    ): boolean {
      const lines = contents === '' ? [] : contents.split('\n');
      const nextLines = mutator(lines);
      if (!nextLines) return false;

      let newContents = nextLines.join('\n');
      if (newContents.length > 0 && !newContents.endsWith('\n')) {
        newContents += '\n';
      }
      this._latestFileText = newContents;
      if (!skipRender) {
        this._applyTodoText(newContents);
      }
      this._enqueueWrite(newContents);
      return true;
    }

    private async _mutateTodoLines(
      allowCreate: boolean,
      mutator: (lines: string[]) => string[] | null,
      skipRender: boolean = false,
    ): Promise<boolean> {
      if (this._latestFileText !== null) {
        return this._applyMutationLines(this._latestFileText, mutator, skipRender);
      }

      const file = Gio.File.new_for_path(this._filePath);
      let contents = '';
      try {
        const [success, rawContents] = await loadFileContentsAsync(file);
        if (success) {
          const decoder = new TextDecoder('utf-8');
          contents = decoder.decode(rawContents);
        } else if (!allowCreate) {
          return false;
        }
      } catch (err: any) {
        if (err.code !== Gio.IOErrorEnum.NOT_FOUND) {
          logError('[TodoWidget] Error reading file for update:', err);
          return false;
        }
        if (!allowCreate) return false;
      }

      this._latestFileText = contents;
      return this._applyMutationLines(contents, mutator, skipRender);
    }

    private _flushPendingToggles(skipRender: boolean = false): void {
      this._activeToggleAnimations = 0;
      if (this._pendingToggleIndices.size === 0) return;
      const indices = Array.from(this._pendingToggleIndices);
      this._pendingToggleIndices.clear();
      this._toggleTasksCompleted(indices, skipRender);
    }

    private async _addTask(text: string): Promise<void> {
      try {
        this._flushPendingToggles();
        let taskToAdd = text.trim();
        if (this._selectedProject !== '__all__' && this._selectedProject !== '__inbox__') {
          const extracted = splitTaskNote(taskToAdd);
          if (!extracted.outsideText.match(/(?:^|\s)(?<![\\/])[#+]\S+/)) {
            if (extracted.usedBraces) {
              let openIdx = -1;
              for (let i = 0; i < taskToAdd.length; i++) {
                if (taskToAdd[i] === '\\' && i + 1 < taskToAdd.length) {
                  i++;
                  continue;
                }
                if (taskToAdd[i] === '{') {
                  openIdx = i;
                  break;
                }
              }
              if (openIdx > 0) {
                const before = taskToAdd.slice(0, openIdx).trimEnd();
                const rest = taskToAdd.slice(openIdx);
                taskToAdd = `${before} #${this._selectedProject} ${rest}`;
              } else {
                taskToAdd = `${taskToAdd} #${this._selectedProject}`;
              }
            } else {
              const taskLines = taskToAdd.split('\n');
              taskLines[0] = `${taskLines[0].trimEnd()} #${this._selectedProject}`;
              taskToAdd = taskLines.join('\n');
            }
          }
        }
        this._recentlyAddedTask = taskToAdd;

        await this._mutateTodoLines(true, (lines) => {
          const cleanLines = [...lines];
          while (cleanLines.length > 0 && cleanLines[cleanLines.length - 1].trim() === '') {
            cleanLines.pop();
          }
          cleanLines.push(...taskToAdd.split('\n'));
          return cleanLines;
        });
      } catch (err) {
        logError('[TodoWidget] Error adding task:', err);
      }
    }

    private async _toggleTasksCompleted(
      indices: number[],
      skipRender: boolean = false,
    ): Promise<void> {
      try {
        const uniqueDesc = Array.from(new Set(indices)).sort((a, b) => b - a);
        if (uniqueDesc.length === 0) return;

        await this._mutateTodoLines(
          false,
          (lines) => {
            const blocks = splitTodoBlocks(lines);
            const completedBehavior = this._settings.get_string('completed-behavior');
            let changed = false;

            for (const index of uniqueDesc) {
              const block = blocks[index];
              if (!block) continue;
              changed = true;

              const lineCount = block.endLine - block.startLine + 1;
              if (completedBehavior === 'delete') {
                lines.splice(block.startLine, lineCount);
                this._remapExpandedAfterDelete(index);
              } else {
                const firstLine = lines[block.startLine];
                const leadingWs = firstLine.match(/^[\t ]*/)?.[0] ?? '';
                const firstTrimmed = firstLine.trimStart();
                lines[block.startLine] = firstTrimmed.startsWith('x ')
                  ? `${leadingWs}${firstTrimmed.slice(2)}`
                  : `${leadingWs}x ${firstTrimmed}`;
              }
            }

            return changed ? lines : null;
          },
          skipRender,
        );
      } catch (err) {
        logError('[TodoWidget] Error toggling task completed:', err);
      }
    }

    private async _editTask(index: number, newText: string): Promise<void> {
      try {
        const updated = await this._mutateTodoLines(false, (lines) => {
          const blocks = splitTodoBlocks(lines);
          const block = blocks[index];
          if (!block) return null;

          const wasCompleted = block.rawText.trim().startsWith('x ');
          const cleaned = newText.trim();
          const finalBlockText =
            wasCompleted && !cleaned.startsWith('x ') ? `x ${cleaned}` : cleaned;
          const replacementLines = finalBlockText.length > 0 ? finalBlockText.split('\n') : [];
          lines.splice(
            block.startLine,
            block.endLine - block.startLine + 1,
            ...replacementLines,
          );
          if (replacementLines.length === 0) {
            this._remapExpandedAfterDelete(index);
          }
          return lines;
        });
        if (!updated) {
          await this._updateTodoList();
        }
      } catch (err) {
        logError('[TodoWidget] Error editing task:', err);
        this._renderTasks();
      }
    }

    private async _reorderTask(
      fromTaskIndex: number,
      targetTaskIndex: number,
      placeAfter: boolean,
    ): Promise<void> {
      try {
        await this._mutateTodoLines(false, (lines) => {
          const blocks = splitTodoBlocks(lines);
          if (
            fromTaskIndex < 0 ||
            fromTaskIndex >= blocks.length ||
            targetTaskIndex < 0 ||
            targetTaskIndex >= blocks.length ||
            fromTaskIndex === targetTaskIndex
          ) {
            return null;
          }

          const fromBlock = blocks[fromTaskIndex];
          const targetBlock = blocks[targetTaskIndex];
          const fromCount = fromBlock.endLine - fromBlock.startLine + 1;
          const movedLines = lines.splice(fromBlock.startLine, fromCount);

          let insertLine = placeAfter ? targetBlock.endLine + 1 : targetBlock.startLine;
          if (fromBlock.startLine < targetBlock.startLine) {
            insertLine -= fromCount;
          }
          lines.splice(insertLine, 0, ...movedLines);

          let newTaskIdx = targetTaskIndex;
          if (fromTaskIndex < targetTaskIndex) newTaskIdx -= 1;
          if (placeAfter) newTaskIdx += 1;
          this._remapExpandedAfterReorder(fromTaskIndex, newTaskIdx);
          return lines;
        });
      } catch (err) {
        logError('[TodoWidget] Error reordering task:', err);
      }
    }

    private async _clearCompletedTasks(): Promise<boolean> {
      try {
        return await this._mutateTodoLines(false, (lines) => {
          const blocks = splitTodoBlocks(lines);
          const lineRangesToDelete: { startLine: number; count: number }[] = [];

          for (const block of blocks) {
            const trimmed = block.rawText.trim();
            if (!trimmed.startsWith('x ')) {
              continue;
            }
            let shouldDelete = false;
            if (this._selectedProject === '__all__') {
              shouldDelete = true;
            } else {
              const rawTaskText = trimmed.slice(2).trimStart();
              const extracted = splitTaskNote(rawTaskText);
              const sourceForProjects = extracted.outsideText;
              const projectMatches = sourceForProjects.match(
                /(?:^|\s)(?<![\\/])[#+]([A-Za-z0-9_\-]+)/g,
              );
              const projects = projectMatches
                ? projectMatches.map((m) => m.trim().replace(/^[#+]/, ''))
                : [];
              if (this._selectedProject === '__inbox__') {
                shouldDelete = projects.length === 0;
              } else {
                shouldDelete = projects.includes(this._selectedProject);
              }
            }
            if (shouldDelete) {
              lineRangesToDelete.push({
                startLine: block.startLine,
                count: block.endLine - block.startLine + 1,
              });
            }
          }

          if (lineRangesToDelete.length === 0) return null;

          for (let i = lineRangesToDelete.length - 1; i >= 0; i--) {
            const range = lineRangesToDelete[i];
            lines.splice(range.startLine, range.count);
          }
          this._expandedNotes.clear();
          return lines;
        });
      } catch (err) {
        logError('[TodoWidget] Error clearing completed tasks:', err);
        return false;
      }
    }

    private async _writeTodoFile(path: string, content: string): Promise<void> {
      const file = Gio.File.new_for_path(path);
      const encoder = new TextEncoder();
      const bytes = encoder.encode(content);
      const gbytes = GLib.Bytes.new(bytes);

      const doWrite = () => {
        return new Promise<void>((resolve, reject) => {
          file.replace_contents_bytes_async(
            gbytes,
            null,
            false,
            Gio.FileCreateFlags.REPLACE_DESTINATION,
            null,
            (_file, res) => {
              try {
                const [success] = file.replace_contents_finish(res);
                if (success) {
                  resolve();
                } else {
                  reject(new Error('Failed to write contents'));
                }
              } catch (e) {
                reject(e);
              }
            },
          );
        });
      };

      try {
        await doWrite();
      } catch (err: any) {
        if (err.code === Gio.IOErrorEnum.NOT_FOUND) {
          const parent = file.get_parent();
          if (parent) {
            try {
              await makeDirectoryWithParentsAsync(parent);
              await doWrite();
              return;
            } catch (dirErr) {
              logError('[TodoWidget] Failed to create directories for writing:', dirErr);
              throw dirErr;
            }
          }
        }
        throw err;
      }
    }

    private _isInteractive(actor: any): boolean {
      if (!actor) return false;

      try {
        const gtypeName = GObject.type_name(actor.constructor as any);
        if (
          gtypeName &&
          (gtypeName.includes('Button') ||
            gtypeName.includes('Entry') ||
            gtypeName.includes('Text') ||
            gtypeName.includes('ScrollBar') ||
            gtypeName.includes('ScrollView'))
        ) {
          return true;
        }
      } catch (e) {
        // Fallback to constructor name check
      }

      const className = actor.constructor.name;
      if (
        className &&
        (className.includes('Button') ||
          className.includes('Entry') ||
          className.includes('Text') ||
          className.includes('ScrollBar') ||
          className.includes('ScrollView'))
      ) {
        return true;
      }

      if (typeof actor.get_style_class_name === 'function') {
        const styleClass = actor.get_style_class_name();
        if (
          styleClass &&
          (styleClass.includes('button') ||
            styleClass.includes('checkbox') ||
            styleClass.includes('entry') ||
            styleClass.includes('drag-handle') ||
            styleClass.includes('note-toggle') ||
            styleClass.includes('project'))
        ) {
          return true;
        }
      }

      return false;
    }

    private _onButtonPress(event: any): boolean {
      if (event.get_button() !== 1) {
        return Clutter.EVENT_PROPAGATE;
      }

      const [x, y] = event.get_coords();

      // Find the clicked actor under the cursor using global stage picking
      let actor: any = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);

      if (this._editingTaskIndex !== null) {
        let check: any = actor;
        let inEditEntry = false;
        let isInteractiveActor = false;
        while (check && check !== this) {
          const sc =
            typeof check.get_style_class_name === 'function' ? check.get_style_class_name() : '';
          if (sc && sc.includes('todo-edit-entry')) {
            inEditEntry = true;
            break;
          }
          if (this._isInteractive(check)) {
            isInteractiveActor = true;
          }
          check = check.get_parent();
        }
        if (!inEditEntry && !isInteractiveActor) {
          this._cancelEditTask();
        }
      }

      if (this._settings.get_boolean('lock-position')) {
        return Clutter.EVENT_PROPAGATE;
      }

      // Bypass dragging if clicking interactive controls
      while (actor && actor !== this) {
        if (this._isInteractive(actor)) {
          return Clutter.EVENT_PROPAGATE;
        }
        actor = actor.get_parent();
      }

      this._dragging = true;
      const [widgetX, widgetY] = this.get_position();
      this._dragX = x - widgetX;
      this._dragY = y - widgetY;

      return Clutter.EVENT_STOP;
    }

    private _onMotion(event: any): boolean {
      if (!this._dragging) {
        return Clutter.EVENT_PROPAGATE;
      }

      const [x, y] = event.get_coords();
      const newX = x - this._dragX;
      const newY = y - this._dragY;

      this.set_position(Math.round(newX), Math.round(newY));

      return Clutter.EVENT_STOP;
    }

    private _onButtonRelease(event: any): boolean {
      if (!this._dragging) {
        return Clutter.EVENT_PROPAGATE;
      }

      this._dragging = false;

      const monitor = Main.layoutManager.primaryMonitor;
      if (monitor) {
        const [x, y] = this.get_position();
        const pctX = ((x - monitor.x) / monitor.width) * 100;
        const pctY = ((y - monitor.y) / monitor.height) * 100;

        this._settings.set_double('position-x', pctX);
        this._settings.set_double('position-y', pctY);
      }

      return Clutter.EVENT_STOP;
    }

    destroy(): void {
      this._destroyed = true;
      this._flushPendingToggles(true);
      this._endTaskDrag(false);
      this._releaseShortcutSession();
      this._hideTooltip();
      if (this._tooltipLabel) {
        this._tooltipLabel.remove_all_transitions();
        const p = this._tooltipLabel.get_parent();
        if (p) p.remove_child(this._tooltipLabel);
        this._tooltipLabel.destroy();
        this._tooltipLabel = null;
      }
      this._clearTimer();
      if (this._fileMonitor) {
        (this._fileMonitor as any).disconnectObject(this);
        this._fileMonitor.cancel();
        this._fileMonitor = null;
      }
      this._settings.disconnectObject(this);
      this.destroy_all_children();
      this._hideTooltip();
      super.destroy();
    }
  },
);

export default class TodoWidgetExtension extends Extension {
  private _widget: InstanceType<typeof TodoWidget> | null = null;
  private _settings: any = null;
  private _alwaysOnTopId: number = 0;
  private _tempElevated = false;

  enable(): void {
    this._settings = this.getSettings();
    this._widget = new TodoWidget(this._settings, (elevate: boolean) => {
      if (this._tempElevated === elevate) return;
      this._tempElevated = elevate;
      this._detachWidget();
      this._attachWidget();
    });
    this._attachWidget();

    this._alwaysOnTopId = this._settings.connect('changed::always-on-top', () => {
      this._tempElevated = false;
      this._detachWidget();
      this._attachWidget();
    });

    Main.wm.addKeybinding(
      'shortcut-add-task',
      this._settings,
      Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
      Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW,
      () => {
        this._widget?.openAddBoxFromShortcut();
      },
    );
  }

  private _attachWidget(): void {
    if (!this._widget || !this._settings) return;

    const alwaysOnTop = this._settings.get_boolean('always-on-top') || this._tempElevated;
    if (alwaysOnTop) {
      Main.layoutManager.addTopChrome(this._widget, {
        affectsStruts: false,
        trackFullscreen: false,
      });
    } else {
      Main.layoutManager._backgroundGroup.add_child(this._widget);
    }
  }

  private _detachWidget(): void {
    if (!this._widget) return;

    const parent = this._widget.get_parent();
    if (parent) {
      if (parent === Main.layoutManager.uiGroup) {
        Main.layoutManager.removeChrome(this._widget);
      } else {
        parent.remove_child(this._widget);
      }
    }
  }

  disable(): void {
    Main.wm.removeKeybinding('shortcut-add-task');

    if (this._settings && this._alwaysOnTopId) {
      this._settings.disconnect(this._alwaysOnTopId);
      this._alwaysOnTopId = 0;
    }

    this._tempElevated = false;
    if (this._widget) {
      this._detachWidget();
      this._widget.destroy();
      this._widget = null;
    }

    this._settings = null;
  }
}
