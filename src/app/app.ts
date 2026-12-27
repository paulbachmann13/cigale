import { COLORS, type Annot, STAMPS, type Rgb, rgbToCss } from '../data/annotations';
import { History } from '../data/history';
import { classifyPdfError, hasPdfHeader } from '../data/pdf-files';
import { formatZoom, stepZoom } from '../data/zoom';
import { fmt, plural, t } from '../i18n/fr';
import { loadPdf } from '../pdf/engine';
import { listMarksOp } from '../pdf/ops-client';
import { strokesFromAnnots } from '../data/ink-model';
import { DocView, type ViewMode } from '../pdf/viewer';
import { deleteBackupsNamed } from '../storage/backups';
import { deleteDraft, holdDraft, isDraftHeld, listDrafts, listFreeDrafts, newDraftId, readDraft, saveDraft } from '../storage/autosave';
import { forgetRecent, recentHandle, rememberFile } from '../storage/recent';
import { type PenKind, PENS } from '../data/ink';
import { InkStore } from './ink-store';
import { type AnnotHost, Annotator, type Style, type Tool } from './annotator';
import { CommentsPanel } from './comments';
import { hasFormFields } from './forms';
import { askPassword, askUnsaved, confirmDialog, showMessage } from './dialogs';
import { clear, h, toast } from './dom';
import { Editing } from './editing';
import { type PickedFile, filesFromDrop, pickPdfs, readFromHandle } from './files';
import { buildHome, type DocToolId, openSettings, openVersions, openWhatsNew } from './home';
import { type IconName, icon } from './icons';
import { type MenuItem, showMenu } from './menu';
import { openPalette } from './palette';
import { openAlternatePagesDialog } from './alternate-pages';
import { openRotateDialog, rotateAndTell } from './rotate-pages';
import { openColorPicker, syncCustomButton } from './color-picker';
import { openCompressDialog } from './compress';
import { openExportCommentsDialog } from './export-comments';
import { bindExternalLinks } from './links';
import { buildOutline } from './outline';
import { printDocument } from './print';
import { destroyWindow, isTauri, onCloseRequested, onFinderOpen, onQuitRequest, focusWindow, hasOtherWindows, isMainWindow, openDesktopWindow, takeStartupOpens, tauriHandleFromPath } from './tauri-files';
import { PageList } from './pagelist';
import { openCombineDialog, openSplitDialog } from './tools';
import { openExportImagesDialog } from './export-images';
import { compareWithOther } from './compare';
import { openExportTextDialog } from './export-text';
import { PenDock } from './pen-dock';
import { openPropertiesDialog } from './properties';
import { pickImageFile, prepareImage } from './image-import';
import { askInsertPages, openNotebookDialog } from './notebook';
import { openOcrDialog } from './ocr';
import { applyRedaction } from './redact';
import { openRegionDialog } from './region';
import { askSignature } from './signature';
import { openCropDialog, openProtectDialog, openHeaderFooterDialog, openWatermarkDialog } from './page-tools';
import { type Session, isDirty } from './session';
import { type PenFavorite, loadSettings, saveSettings } from './settings';

const FIT_VALUES = ['page-width', 'page-fit', 'page-actual'] as const;
const ZOOM_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 8];
const PANEL_THUMB = 132;
const GRID_THUMB_DEFAULT = 170;

/** Des champs de formulaire ou de l'encre ne sont pas encore dans les octets du document : à écrire avant de les lire. */
const isDirtyForm = (s: Session) => s.formModified || s.ink.model.changedSince(s.history.inkVersions).length > 0;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform) || /Mac OS/.test(navigator.userAgent);
const mod = isMac ? '⌘' : 'Ctrl+';

export class App {
  readonly sessions: Session[] = [];
  private active: Session | null = null;
  private nextId = 1;
  private panelTab: 'thumbnails' | 'bookmarks' | 'comments' = 'thumbnails';
  private annotTool: Tool | null = null;
  private annotStyle: Style = { color: [0.85, 0.15, 0.15], width: 2, fontSize: 14, stamp: 'approved', pen: 'pen' };
  /** Couleur et épaisseur retenues pour chaque stylo. */
  private penColors: Record<PenKind, Rgb> = { pen: PENS.pen.color, fountain: PENS.fountain.color, highlighter: PENS.highlighter.color };
  private penWidths: Record<PenKind, number> = { pen: PENS.pen.width, fountain: PENS.fountain.width, highlighter: PENS.highlighter.width };
  private rulerBtn = this.iconButton('tool-ruler', t.annot.ruler, 'ruler', () => this.toggleRuler());
  private penDock!: PenDock;
  private favBox = h('span', { class: 'pen-favs', id: 'pen-favs' });
  private favAdd = this.iconButton('pen-fav-add', t.annot.favAdd, 'star', () => this.openFavoritesMenu());
  private penSelect = h('select', { id: 'annot-pen', 'aria-label': t.annot.pen });
  private annotBar = h('div', { class: 'toolbar annot-toolbar', id: 'annot-toolbar', role: 'toolbar', 'aria-label': t.annot.toolbar, hidden: true });
  private toolButtons: Record<string, HTMLButtonElement> = {};
  private widthSelect = h('select', { id: 'annot-width', 'aria-label': t.annot.width });
  private sizeSelect = h('select', { id: 'annot-size', 'aria-label': t.annot.fontSize });
  private swatches: HTMLButtonElement[] = [];
  /** Bouton « Autre couleur… » de la barre du haut. */
  private customSwatch = h('button', { type: 'button', class: 'swatch custom-color', id: 'annot-color-custom', title: t.color.other, 'aria-label': t.color.other, 'aria-haspopup': 'dialog', onclick: () => openColorPicker(this.customSwatch, this.active?.annotator.selection?.color ?? this.annotStyle.color, (c) => this.setColor(c)) });
  private toolColors: Partial<Record<Tool, Rgb>> = { highlight: COLORS[0].rgb, underline: COLORS[3].rgb, strikeout: COLORS[3].rgb };
  private commentsBadge = h('span', { class: 'panel-badge', id: 'comments-badge', hidden: true });
  private commentsTabBtn = h('button', { id: 'panel-tab-comments', role: 'tab' }, t.annot.panel);
  private fileInput = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true, id: 'file-input', hidden: true });
  private editing: Editing;

  // éléments de l'interface
  private tabsEl = h('div', { class: 'tabs', role: 'tablist', 'aria-label': t.tabs.list });
  private homeEl: HTMLElement;
  private workspace = h('section', { id: 'workspace', hidden: true });
  private docsEl = h('div', { class: 'docs' });
  private leftPanel = h('aside', { class: 'left-panel', id: 'left-panel', 'aria-label': t.panels.label });
  private panelBody = h('div', { class: 'panel-body' });
  private pageInput = h('input', { type: 'number', id: 'page-input', min: 1, value: 1, 'aria-label': t.toolbar.goToPage });
  private pageCount = h('span', { id: 'page-count' });
  private zoomSelect = h('select', { id: 'zoom-select', 'aria-label': t.toolbar.zoom });
  private customZoomOption = h('option', { value: 'custom', hidden: true });
  private viewSelect = h('select', { id: 'view-mode', 'aria-label': t.toolbar.view });
  private findBar = h('div', { class: 'findbar', id: 'findbar', hidden: true, role: 'search' });
  private findInput = h('input', { type: 'search', id: 'find-input', placeholder: t.find.placeholder, 'aria-label': t.find.placeholder });
  private findCount = h('span', { id: 'find-count', 'aria-live': 'polite' });
  private findCase = h('input', { type: 'checkbox', id: 'find-case' });
  private findAccents = h('input', { type: 'checkbox', id: 'find-accents' });
  private loadingEl = h('div', { class: 'loading', id: 'loading', hidden: true, role: 'status' });
  private formBanner = h('div', { class: 'form-banner', id: 'form-banner', hidden: true, role: 'status' });
  private statusEl = h('span', { class: 'topbar-status', id: 'status', role: 'status' });
  private fileButton = h('button', { class: 'topbar-file', id: 'file-menu', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, t.file.menu);
  private thumbSize = h('input', { type: 'range', id: 'thumb-size', min: 90, max: 320, step: 10, value: GRID_THUMB_DEFAULT, 'aria-label': t.pages.thumbSize });
  private selectionInfo = h('span', { class: 'selection-info', id: 'selection-info', 'aria-live': 'polite' });
  private editButtons: Record<string, HTMLButtonElement> = {};
  private findTimer: number | undefined;
  private closing = false;
  private signature: { png: Uint8Array; width: number; height: number } | null = null;
  private image: { bytes: Uint8Array; width: number; height: number } | null = null;
  private formDismissed = new Set<number>();
  private redactApplyBtn = h('button', { class: 'primary', id: 'redact-apply', type: 'button', hidden: true, onclick: () => void this.applyRedactionNow() }, t.docTools.redactApply);

  constructor(private root: HTMLElement) {
    this.homeEl = buildHome(this);
    this.editing = new Editing({
      reload: (s, bytes, selection) => this.reload(s, bytes, selection),
      openNew: (name, bytes) => this.openBytes(name, bytes, { unsaved: true }),
      refresh: (s) => this.refreshState(s),
      busy: (text, onCancel) => this.showOverlay(text, onCancel),
      idle: () => this.hideLoading(),
      setStatus: (text) => this.setStatus(text, ''),
      rememberOpened: (s) => void rememberFile(s.name, s.history.current.length, s.handle).then(() => this.refreshHome()),
      pendingSelect: (s, id) => (s.pendingSelect = id),
      author: () => loadSettings().author || t.annot.defaultAuthor,
      forgetOriginal: (s) => this.forgetOriginal(s),
      resetHistory: async (s) => {
        s.history = new History(s.history.current, false);
        this.refreshState(s);
      },
    });
    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files ?? []).map((file) => ({ file }));
      this.fileInput.value = '';
      void this.openPicked(files).then(() => this.runPendingTool());
    });
    // Sélecteur de repli fermé sans choix : l'outil demandé depuis l'accueil est abandonné.
    this.fileInput.addEventListener('cancel', () => (this.pendingTool = null));
    this.buildShell();
    this.bindGlobalEvents();
    this.showHome();
    void listFreeDrafts().then((d) => d.length && toast(t.home.resumeFound));
  }

  // ───────────────────────── construction de l'interface ─────────────────────────

  private iconButton(id: string, label: string, content: string | IconName, onclick: () => void): HTMLButtonElement {
    const isIcon = content.length > 1 && /^[a-zA-Z]+$/.test(content);
    const btn = h('button', { id, class: 'tool', title: label, 'aria-label': label, type: 'button', onclick });
    btn.append(isIcon ? icon(content as IconName) : document.createTextNode(content));
    return btn;
  }

  /** Bouton écrit en toutes lettres, réservé aux documents ouverts. */
  private textButton(id: string, text: string, label: string, run: () => void): HTMLButtonElement {
    const b = this.iconButton(id, label, '', run);
    b.textContent = text;
    b.classList.add('tool-text');
    this.editButtons[id] = b;
    return b;
  }

  /** Flèches de la barre : la page qu'on regarde ; en « Organiser les pages » ou avec plusieurs miniatures choisies, celles-là. */
  private async rotateShown(s: Session, delta: 90 | -90): Promise<void> {
    const many = s.organizing || s.selection.length > 1;
    const pages = many ? this.editing.targetPages(s) : [Math.min(Math.max(s.view.page - 1, 0), s.view.pageCount - 1)];
    await rotateAndTell(s, this.editing, pages, delta);
  }

  private editButton(id: string, label: string, name: IconName, run: () => void): HTMLButtonElement {
    const b = this.iconButton(id, label, name, run);
    this.editButtons[id] = b;
    return b;
  }

  private buildShell() {
    const homeTab = h('button', { class: 'tab home-tab', id: 'tab-home', role: 'tab', onclick: () => this.showHome() }, t.tabs.home);
    this.tabsEl.append(homeTab);
    this.fileButton.onclick = () => this.openFileMenu();

    const topbar = h(
      'header',
      { class: 'topbar' },
      this.fileButton,
      h('span', { class: 'brand' }, h('img', { src: `${import.meta.env.BASE_URL}icon.svg`, alt: '', width: 20, height: 20 }), t.app.name),
      this.tabsEl,
      this.statusEl,
    );

    // barre d'outils du visualiseur
    const zoomPresets = [
      ...FIT_VALUES.map((v) =>
        h('option', { value: v }, v === 'page-width' ? t.toolbar.fitWidth : v === 'page-fit' ? t.toolbar.fitPage : t.toolbar.actualSize),
      ),
      ...ZOOM_OPTIONS.map((z) => h('option', { value: String(z) }, formatZoom(z))),
    ];
    this.zoomSelect.append(this.customZoomOption, ...zoomPresets);
    this.zoomSelect.onchange = () => this.active?.view.setZoom(this.zoomSelect.value === 'custom' ? this.active.view.scale : isFinite(Number(this.zoomSelect.value)) ? Number(this.zoomSelect.value) : this.zoomSelect.value);

    this.viewSelect.append(
      h('option', { value: 'continuous' }, t.toolbar.viewContinuous),
      h('option', { value: 'single' }, t.toolbar.viewSingle),
      h('option', { value: 'two-pages' }, t.toolbar.viewTwoPages),
    );
    this.viewSelect.onchange = () => this.active?.view.setViewMode(this.viewSelect.value as ViewMode);

    this.pageInput.onchange = () => {
      const n = Number(this.pageInput.value);
      if (this.active && Number.isFinite(n)) this.active.view.page = n;
    };

    const insertBtn = this.editButton('btn-insert', t.pages.insert, 'insert', () => this.openInsertMenu(insertBtn));
    this.thumbSize.oninput = () => this.active?.grid?.setWidth(Number(this.thumbSize.value));

    const toolbar = h(
      'div',
      { class: 'toolbar', role: 'toolbar', 'aria-label': t.toolbar.label },
      this.iconButton('btn-panel', t.toolbar.leftPanel, 'panel', () => this.togglePanel()),
      this.iconButton('btn-save', `${t.file.save} (${mod}S)`, 'save', () => void this.save()),
      this.iconButton('btn-undo', `${t.pages.undo} (${mod}Z)`, 'undo', () => void this.undo()),
      this.iconButton('btn-redo', `${t.pages.redo} (${isMac ? '⇧⌘Z' : 'Ctrl+Y'})`, 'redo', () => void this.redo()),
      h('span', { class: 'sep' }),
      h('span', { class: 'nav-group' },
        this.iconButton('btn-prev', t.toolbar.previousPage, '↑', () => this.goRelative(-1)),
        this.iconButton('btn-next', t.toolbar.nextPage, '↓', () => this.goRelative(1)),
        this.pageInput,
        this.pageCount,
        h('span', { class: 'sep' }),
        this.iconButton('btn-zoom-out', t.toolbar.zoomOut, '−', () => this.zoomStep(-1)),
        this.zoomSelect,
        this.iconButton('btn-zoom-in', t.toolbar.zoomIn, '+', () => this.zoomStep(1)),
        this.iconButton('btn-fit-width', t.toolbar.fitWidth, '↔', () => this.active?.view.setZoom('page-width')),
        this.iconButton('btn-fit-page', t.toolbar.fitPage, '⛶', () => this.active?.view.setZoom('page-fit')),
        h('span', { class: 'sep' }),
        this.viewSelect,
      ),
      h('span', { class: 'sep' }),
      this.editButton('btn-rot-left', `${t.pages.rotateLeft}`, 'rotateLeft', () => void this.withActive((s) => this.rotateShown(s, -90))),
      this.editButton('btn-rot-right', `${t.pages.rotateRight}`, 'rotateRight', () => void this.withActive((s) => this.rotateShown(s, 90))),
      this.textButton('btn-rot-more', t.rotate.button, t.rotate.title, () => this.active && openRotateDialog(this.active, this.editing)),
      this.editButton('btn-duplicate', t.pages.duplicate, 'duplicate', () => void this.withActive((s) => this.editing.duplicate(s))),
      this.editButton('btn-delete', `${t.pages.delete} (⌫)`, 'trash', () => void this.withActive((s) => this.editing.remove(s))),
      insertBtn,
      this.editButton('btn-extract', t.pages.extract, 'extract', () => void this.withActive((s) => this.editing.extract(s))),
      h('span', { class: 'sep' }),
      this.iconButton('btn-organize', t.pages.organize, 'grid', () => this.toggleOrganize()),
      this.iconButton('btn-pen', t.annot.penMode, 'pen', () => this.togglePenMode()),
      this.iconButton('btn-comment', t.annot.mode, 'comment', () => this.toggleCommentMode()),
      this.iconButton('btn-tools', t.docTools.menu, 'tools', () => this.openToolsMenu()),
      this.thumbSize,
      this.selectionInfo,
      h('span', { class: 'spacer' }),
      this.iconButton('btn-search', t.toolbar.search, 'search', () => this.toggleFind()),
      this.iconButton('btn-fullscreen', t.toolbar.fullscreen, '⤢', () => this.toggleFullscreen()),
    );
    this.editButtons['btn-organize'] = toolbar.querySelector<HTMLButtonElement>('#btn-organize')!;
    this.buildAnnotBar();
    this.penDock = new PenDock(this.docsEl, {
      state: () => ({ tool: this.annotTool, pen: this.annotStyle.pen, color: this.annotStyle.color, width: this.annotStyle.width, rulerOn: !!this.active?.ink.ruler.visible, canUndo: !!this.active?.history.canUndo, canRedo: !!this.active?.history.canRedo }),
      setTool: (tool) => this.setAnnotTool(tool),
      setPen: (pen) => this.choosePen(pen),
      setColor: (rgb) => this.setColor(rgb),
      setWidth: (w) => {
        this.annotStyle.width = w;
        this.rememberPen();
        this.pushStyle({ width: w });
      },
      toggleRuler: () => this.toggleRuler(),
      undo: () => void this.undo(),
      redo: () => void this.redo(),
      openFavorites: (anchor) => this.openFavoritesMenu(anchor),
      close: () => this.setAnnotTool(null),
    });
    this.thumbSize.hidden = true;

    // volet gauche : miniatures / signets
    const panelTabs = h(
      'div',
      { class: 'panel-tabs', role: 'tablist' },
      h('button', { id: 'panel-tab-thumbnails', role: 'tab', onclick: () => this.setPanelTab('thumbnails') }, t.panels.thumbnails),
      h('button', { id: 'panel-tab-bookmarks', role: 'tab', onclick: () => this.setPanelTab('bookmarks') }, t.panels.bookmarks),
      this.commentsTabBtn,
    );
    this.commentsTabBtn.append(this.commentsBadge);
    this.commentsTabBtn.onclick = () => this.setPanelTab('comments');
    this.leftPanel.append(panelTabs, this.panelBody);

    // barre de recherche
    this.findInput.addEventListener('input', () => {
      window.clearTimeout(this.findTimer);
      this.findTimer = window.setTimeout(() => this.runFind(false), 150);
    });
    this.findInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        window.clearTimeout(this.findTimer);
        this.runFind(true, e.shiftKey);
      } else if (e.key === 'Escape') this.closeFind();
    });
    const optionChanged = () => this.runFind(false);
    this.findCase.onchange = optionChanged;
    this.findAccents.onchange = optionChanged;
    this.findBar.append(
      this.findInput,
      this.iconButton('find-prev', t.find.previous, '↑', () => this.runFind(true, true)),
      this.iconButton('find-next', t.find.next, '↓', () => this.runFind(true)),
      h('label', { class: 'check' }, this.findCase, t.find.matchCase),
      h('label', { class: 'check' }, this.findAccents, t.find.diacritics),
      this.findCount,
      this.iconButton('find-close', t.find.close, '✕', () => this.closeFind()),
    );

    const center = h('div', { class: 'center' }, this.formBanner, this.findBar, this.docsEl);
    this.workspace.append(toolbar, this.annotBar, h('div', { class: 'body' }, this.leftPanel, center));

    this.root.append(topbar, this.homeEl, this.workspace, this.fileInput, this.loadingEl);
    this.setPanelTab('thumbnails');
    if (window.innerWidth < 760) this.leftPanel.classList.add('collapsed');
  }

  private openFileMenu() {
    const items = this.fileMenuItems();
    this.fileButton.setAttribute('aria-expanded', 'true');
    const menu = showMenu(items, this.fileButton, () => this.fileButton.setAttribute('aria-expanded', 'false'));
    menu.id = 'file-menu-list';
  }

  /** Commandes du menu « Fichier » : une seule liste pour le menu et pour la palette de commandes. */
  private fileMenuItems(): MenuItem[] {
    const s = this.active;
    const has = !!s && !this.workspace.hidden;
    return [
      { id: 'home', label: t.file.home, run: () => this.showHome() },
      { id: 'new-window', label: t.file.newWindow, run: () => void this.openNewWindow(), separatorBefore: true },
      { id: 'open', label: t.file.open, shortcut: `${mod}O`, run: () => void this.openDialog(), separatorBefore: true },
      { id: 'new-notebook', label: `${t.home.notebook}…`, run: () => this.openNewNotebook(), separatorBefore: true },
      { id: 'combine', label: t.file.combine, run: () => this.openCombine() },
      { id: 'split', label: t.file.split, disabled: !has, run: () => this.openSplit() },
      { id: 'save', label: t.file.save, shortcut: `${mod}S`, disabled: !has, run: () => void this.save(), separatorBefore: true },
      { id: 'save-as', label: t.file.saveAs, shortcut: isMac ? '⇧⌘S' : 'Ctrl+Maj+S', disabled: !has, run: () => void this.saveAs() },
      { id: 'print', label: t.file.print, shortcut: `${mod}P`, disabled: !has, run: () => void this.print() },
      { id: 'export-comments', label: t.annot.exportComments, disabled: !has, run: () => void this.exportComments() },
      { id: 'properties', label: t.file.properties, disabled: !has, run: () => s && void openPropertiesDialog(s, this.editing) },
      { id: 'close', label: t.file.close, disabled: !has, run: () => s && void this.close(s.id), separatorBefore: true },
      { id: 'close-all', label: t.file.closeAll, disabled: this.sessions.length === 0, run: () => void this.closeAll() },
      ...(isTauri() ? [{ id: 'update', label: t.update.check, run: () => void this.checkForUpdates(false), separatorBefore: true }] : []),
      { id: 'versions', label: t.file.versions, run: () => openVersions(), separatorBefore: true },
      { id: 'settings', label: t.home.settings, run: () => openSettings(this) },
      { id: 'whats-new', label: t.home.whatsNew, run: () => openWhatsNew(this) },
    ];
  }

  /** Toutes les commandes des menus (Fichier, puis Outils si un document est ouvert), pour la palette ⌘K / Ctrl+K. */
  private openCommandPalette() {
    const s = this.active;
    const tools = s && !this.workspace.hidden ? this.toolsMenuItems(s) : [];
    openPalette([...this.fileMenuItems(), ...tools].filter((it) => !it.disabled));
  }

  /** Les outils qui agissent sur un document, une seule définition pour le menu « Outils » et pour l'accueil. */
  private toolRunners(s: Session): Record<DocToolId, () => void> {
    const busy = (text: string, onCancel: () => void) => this.showOverlay(text, onCancel);
    const idle = () => this.hideLoading();
    return {
      split: () => void this.openSplit(),
      alternate: () => openAlternatePagesDialog(s, this.editing),
      rotate: () => openRotateDialog(s, this.editing),
      crop: () => openCropDialog(s, this.editing),
      watermark: () => openWatermarkDialog(s, this.editing),
      headerfooter: () => openHeaderFooterDialog(s, this.editing),
      protect: () => openProtectDialog(s, this.editing),
      unprotect: () => void this.confirmUnprotect(s),
      redact: () => this.startRedaction(),
      ocr: () => openOcrDialog(s, this.editing, busy, idle),
      exportimages: () => openExportImagesDialog(s, this.editing, busy, idle),
      exporttext: () => openExportTextDialog(s, this.editing, busy, idle),
      compare: () => void compareWithOther(s, busy, idle),
      region: () => {
        this.setAnnotTool('clip');
        toast(t.docTools.regionStart);
      },
      compress: () => openCompressDialog(s, this.editing, busy, idle),
    };
  }

  /** Outil demandé depuis l'accueil, en attente du PDF choisi (sélecteur de repli : le choix arrive plus tard, par « change »). */
  private pendingTool: { id: DocToolId; at: number } | null = null;

  /** Depuis l'accueil : on choisit d'abord le PDF, puis l'outil s'ouvre dessus (comme « Tous les outils » d'Acrobat). */
  async runTool(id: DocToolId): Promise<void> {
    // Un document est déjà ouvert (même si l'on regarde l'accueil) : on l'utilise, sans redemander de fichier.
    if (this.active && this.sessions.includes(this.active)) {
      if (this.workspace.hidden) this.activate(this.active.id);
      return void (await this.runToolOnActive(id));
    }
    delete this.fileInput.dataset.fallback;
    const files = await pickPdfs(this.fileInput);
    if (files.length === 0) {
      // sélecteur de repli : le choix arrive plus tard (événement « change ») ; sélecteur annulé : rien à faire
      if (this.fileInput.dataset.fallback) this.pendingTool = { id, at: Date.now() };
      return;
    }
    this.pendingTool = { id, at: Date.now() };
    await this.openPicked(files);
    await this.runPendingTool();
  }

  private async runPendingTool(): Promise<void> {
    const p = this.pendingTool;
    this.pendingTool = null;
    if (p && Date.now() - p.at < 120_000 && this.active && !this.workspace.hidden) await this.runToolOnActive(p.id);
  }

  private async runToolOnActive(id: DocToolId): Promise<void> {
    const s = this.active;
    if (!s) return;
    if (isDirtyForm(s)) await this.editing.flushForm(s);
    this.toolRunners(s)[id]();
  }

  private openToolsMenu() {
    const s = this.active;
    if (!s) return;
    const anchor = this.workspace.querySelector<HTMLElement>('#btn-tools')!;
    showMenu(this.toolsMenuItems(s), anchor);
  }

  /** Commandes du menu « Outils » : une seule liste pour le menu et pour la palette de commandes. */
  private toolsMenuItems(s: Session): MenuItem[] {
    const run = this.toolRunners(s);
    return [
        { id: 'tool-rotate', label: t.rotate.menu, run: run.rotate },
        { id: 'tool-rotate-view', label: t.rotate.view, shortcut: isMac ? '⇧⌘R' : 'Ctrl+Maj+R', run: () => s.view.rotate() },
        { id: 'tool-alternate', label: t.docTools.alternate, run: run.alternate },
        { id: 'tool-watermark', label: t.docTools.watermark, run: run.watermark },
        { id: 'tool-headerfooter', label: t.docTools.headerFooter, run: run.headerfooter },
        { id: 'tool-crop', label: t.docTools.crop, run: run.crop },
        { id: 'tool-protect', label: t.docTools.protect, run: run.protect, separatorBefore: true },
        { id: 'tool-unprotect', label: t.docTools.unprotect, run: run.unprotect },
        { id: 'tool-redact', label: t.docTools.redact, run: run.redact, separatorBefore: true },
        { id: 'tool-ocr', label: t.docTools.ocr, run: run.ocr, separatorBefore: true },
        { id: 'tool-export-images', label: t.docTools.exportImages, run: run.exportimages },
        { id: 'tool-export-text', label: t.docTools.exportText, run: run.exporttext },
        { id: 'tool-compare', label: t.docTools.compare, run: run.compare, separatorBefore: true },
        { id: 'tool-region', label: t.docTools.region, run: run.region },
        { id: 'tool-compress', label: t.docTools.compress, run: run.compress, separatorBefore: true },
      ];
  }

  private async confirmUnprotect(s: Session) {
    if (await confirmDialog(t.docTools.unprotect, t.docTools.unprotectMessage, t.docTools.unprotectGo, t.docTools.cancel)) await this.editing.unprotect(s);
  }

  /** Caviardage : on marque les zones (outil « redact »), puis « Appliquer le caviardage » les noircit pour de bon. */
  private startRedaction() {
    this.setAnnotTool('redact');
  }

  private async applyRedactionNow() {
    const s = this.active;
    if (s) await applyRedaction(s, this.editing, (text, onCancel) => this.showOverlay(text, onCancel), () => this.hideLoading());
  }

  private toolsHost() {
    return {
      busy: (text: string, onCancel: () => void) => this.showOverlay(text, onCancel),
      idle: () => this.hideLoading(),
      openNew: (name: string, bytes: Uint8Array) => this.openBytes(name, bytes, { unsaved: true }),
    };
  }

  /** « Combiner des fichiers » : part du document affiché, s'il y en a un. */
  /** « Nouveau carnet » : un document neuf sur le papier choisi, ouvert directement avec le stylo. */
  openNewNotebook(): void {
    openNotebookDialog(async (name, bytes) => {
      if (await this.openBytes(name, bytes, { unsaved: true })) this.setAnnotTool('ink');
    });
  }

  /** « Insérer des pages… » : papier, copie d'une page ou pages d'un autre PDF, avant ou après une page. */
  private async insertPages(s: Session): Promise<void> {
    if (isDirtyForm(s)) await this.editing.flushForm(s);
    const pages = this.editing.targetPages(s);
    const target = pages[pages.length - 1];
    let pageSize: [number, number] = [595.28, 841.89];
    try {
      const pg = await s.view.pdf.getPage(target + 1);
      const v = pg.view;
      pageSize = [Math.abs(v[2] - v[0]), Math.abs(v[3] - v[1])];
      if (pg.rotate % 180 !== 0) pageSize = [pageSize[1], pageSize[0]]; // le papier inséré à côté d'une page tournée est droit : même forme que l'aperçu
    } catch {
      /* A4 par défaut */
    }
    const choice = await askInsertPages({ pageCount: s.view.pageCount, target, pageSize });
    if (choice) await this.editing.insertPages(s, choice);
  }

  async openCombine(): Promise<void> {
    if (this.active && isDirtyForm(this.active)) await this.editing.flushForm(this.active);
    openCombineDialog(this.toolsHost(), !this.workspace.hidden ? (this.active ?? undefined) : undefined);
  }

  private async openSplit(): Promise<void> {
    if (this.active && isDirtyForm(this.active)) await this.editing.flushForm(this.active);
    if (this.active) openSplitDialog(this.toolsHost(), this.active);
  }

  private openInsertMenu(anchor: HTMLElement) {
    showMenu(
      [
        { id: 'insert-pages', label: t.notebook.menu, run: () => void this.withActive((s) => this.insertPages(s)) },
        { id: 'insert-blank-before', label: t.pages.insertBlankBefore, run: () => void this.withActive((s) => this.editing.insertBlank(s, 'before')), separatorBefore: true },
        { id: 'insert-blank-after', label: t.pages.insertBlankAfter, run: () => void this.withActive((s) => this.editing.insertBlank(s, 'after')) },
        { id: 'insert-file', label: t.pages.insertFile, run: () => void this.withActive((s) => this.editing.insertFromFile(s, Math.max(...this.editing.targetPages(s)) + 1)), separatorBefore: true },
        { id: 'replace-pages', label: t.pages.replaceFile, run: () => void this.withActive((s) => this.editing.replaceFromFile(s)) },
        { id: 'paste-image', label: t.annot.pasteImage, run: () => void this.pasteImageFromClipboard() },
      ],
      anchor,
    );
  }

  private showPageMenu(x: number, y: number) {
    const s = this.active;
    if (!s) return;
    showMenu(
      [
        { id: 'rot-left', label: t.pages.rotateLeft, run: () => void rotateAndTell(s, this.editing, this.editing.targetPages(s), -90) },
        { id: 'rot-right', label: t.pages.rotateRight, run: () => void rotateAndTell(s, this.editing, this.editing.targetPages(s), 90) },
        { id: 'rot-more', label: t.rotate.menu, run: () => openRotateDialog(s, this.editing) },
        { id: 'duplicate', label: t.pages.duplicate, run: () => void this.editing.duplicate(s), separatorBefore: true },
        { id: 'delete', label: t.pages.delete, shortcut: '⌫', run: () => void this.editing.remove(s) },
        { id: 'extract', label: t.pages.extract, run: () => void this.editing.extract(s) },
        { id: 'insert-blank-before', label: t.pages.insertBlankBefore, run: () => void this.editing.insertBlank(s, 'before'), separatorBefore: true },
        { id: 'insert-blank-after', label: t.pages.insertBlankAfter, run: () => void this.editing.insertBlank(s, 'after') },
        { id: 'insert-pages', label: t.notebook.menu, run: () => void this.insertPages(s) },
        { id: 'insert-file', label: t.pages.insertFile, run: () => void this.editing.insertFromFile(s, Math.max(...this.editing.targetPages(s)) + 1) },
        { id: 'replace-pages', label: t.pages.replaceFile, run: () => void this.editing.replaceFromFile(s) },
        { id: 'move-start', label: t.pages.moveStart, run: () => void this.editing.moveToStart(s), separatorBefore: true },
        { id: 'move-end', label: t.pages.moveEnd, run: () => void this.editing.moveToEnd(s) },
        { id: 'move-to', label: t.pages.moveTo, run: () => void this.editing.moveTo(s) },
        { id: 'select-all', label: t.pages.selectAll, shortcut: `${mod}A`, run: () => this.listOf(s).selectAll(), separatorBefore: true },
      ],
      { x, y },
    );
  }

  // ───────────────────────── événements globaux ─────────────────────────

  private bindGlobalEvents() {
    bindExternalLinks();
    document.addEventListener('keydown', (e) => this.onKeyDown(e));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.sessions.forEach((x) => this.scheduleDraft(x, true));
    });
    window.addEventListener('beforeunload', (e) => {
      if (this.sessions.some((s) => isDirty(s))) {
        e.preventDefault();
        e.returnValue = t.confirm.leavePage;
      }
    });
    // Coller une image (capture d'écran, photo copiée…) : elle est posée au milieu de la page affichée
    document.addEventListener('paste', (e) => {
      const target = e.target as HTMLElement | null;
      if (!this.active || this.workspace.hidden || document.querySelector('dialog[open]')) return;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable) return; // du texte qu'on tape : le collage normal
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      if (!file) return;
      e.preventDefault();
      void this.pasteImage(file);
    });
    window.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        document.body.classList.add('dragging');
      }
    });
    window.addEventListener('dragleave', (e) => {
      if (e.relatedTarget === null) document.body.classList.remove('dragging');
    });
    window.addEventListener('drop', (e) => {
      document.body.classList.remove('dragging');
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      void filesFromDrop(e.dataTransfer).then((files) => this.openPicked(files));
    });
    // « Ouvrir avec » (PWA installée)
    const lq = (window as unknown as { launchQueue?: { setConsumer: (cb: (p: { files: FileSystemFileHandle[] }) => void) => void } }).launchQueue;
    lq?.setConsumer((params) => {
      void Promise.all(params.files.map(async (handle) => ({ file: await handle.getFile(), handle }))).then((f) => this.openPicked(f));
    });
  }

  private onKeyDown(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    const target = e.target as HTMLElement;
    const typing = target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;
    if (document.querySelector('dialog[open]')) return;
    const view = this.active?.view;
    const key = e.key.toLowerCase();

    if (mod && key === 'o') {
      e.preventDefault();
      void this.openDialog();
    } else if (mod && key === 's' && this.active && !this.workspace.hidden) {
      e.preventDefault();
      void (e.shiftKey ? this.saveAs() : this.save());
    } else if (mod && key === 'p' && this.active && !this.workspace.hidden) {
      e.preventDefault();
      void this.print();
    } else if (mod && key === 'z' && this.active && !typing && !this.workspace.hidden) {
      e.preventDefault();
      void (e.shiftKey ? this.redo() : this.undo());
    } else if (mod && key === 'y' && this.active && !typing && !this.workspace.hidden) {
      e.preventDefault();
      void this.redo();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.active?.annotator.hasLasso && !typing && !this.workspace.hidden) {
      e.preventDefault();
      this.active.annotator.deleteLasso();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.active?.annotator.selection && !this.active.organizing && !typing && !this.workspace.hidden && !target.closest('.thumbs')) {
      e.preventDefault();
      void this.editing.removeAnnots(this.active, [this.active.annotator.selection.id]);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && this.active && !typing && !this.workspace.hidden && (target.closest('.thumbs') || this.active.organizing)) {
      e.preventDefault();
      void this.editing.remove(this.active);
    } else if (mod && key === 'k' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      this.openCommandPalette();
    } else if (mod && key === 'f' && view && !this.workspace.hidden) {
      e.preventDefault();
      this.openFind();
    } else if (mod && key === 'g' && view && !this.findBar.hidden) {
      e.preventDefault();
      this.runFind(true, e.shiftKey);
    } else if (mod && e.shiftKey && key === 'r' && view) {
      e.preventDefault();
      view.rotate();
    } else if (mod && view && (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd')) {
      e.preventDefault();
      this.zoomStep(1);
    } else if (mod && view && (e.key === '-' || e.code === 'NumpadSubtract')) {
      e.preventDefault();
      this.zoomStep(-1);
    } else if (mod && view && (e.code === 'Digit0' || e.code === 'Numpad0')) {
      e.preventDefault();
      view.setZoom('page-fit');
    } else if (mod && view && (e.code === 'Digit1' || e.code === 'Numpad1')) {
      e.preventDefault();
      view.setZoom('page-actual');
    } else if (mod && view && (e.code === 'Digit2' || e.code === 'Numpad2')) {
      e.preventDefault();
      view.setZoom('page-width');
    } else if (e.key === 'Escape' && !this.findBar.hidden) {
      this.closeFind();
    } else if (e.key === 'Escape' && this.annotTool && this.active) {
      if (this.annotTool === 'select') this.active.annotator.select(null);
      else this.setAnnotTool('select');
    } else if (view && !typing && !mod && !this.workspace.hidden && !target.closest('.thumbs')) {
      // Navigation en mode « page par page » : le défilement natif ne change pas de page.
      if (view.isPagedMode) {
        const next = e.key === 'PageDown' || e.key === 'ArrowRight' || (e.key === ' ' && !e.shiftKey);
        const prev = e.key === 'PageUp' || e.key === 'ArrowLeft' || (e.key === ' ' && e.shiftKey);
        if (next) (e.preventDefault(), this.goRelative(1));
        else if (prev) (e.preventDefault(), this.goRelative(-1));
      }
      if (e.key === 'Home' && view.isPagedMode) (e.preventDefault(), (view.page = 1));
      if (e.key === 'End' && view.isPagedMode) (e.preventDefault(), (view.page = view.pageCount));
    }
  }

  // ───────────────────────── ouverture des fichiers ─────────────────────────

  async openDialog(): Promise<void> {
    await this.openPicked(await pickPdfs(this.fileInput));
  }

  async openPicked(files: PickedFile[]): Promise<void> {
    for (const f of files) await this.openFile(f.file, f.handle, files.length > 1);
  }

  /** Une deuxième fenêtre, pour voir deux documents côte à côte. */
  private async openNewWindow(): Promise<void> {
    if (isTauri()) return openDesktopWindow().catch((e) => toast(fmt(t.file.newWindowFailed, { detail: String(e) })));
    if (!window.open(location.pathname, '_blank', 'popup,width=1000,height=800')) toast(t.file.newWindowBlocked);
  }

  /** Application Mac : ouvre des chemins (double-clic dans le Finder, « Ouvrir avec »). */
  async openPaths(paths: string[]): Promise<void> {
    const files: PickedFile[] = [];
    for (const path of paths) {
      try {
        const handle = tauriHandleFromPath(path);
        files.push({ file: await handle.getFile(), handle });
      } catch (err) {
        await showMessage(t.errors.title, fmt(t.errors.unknown, { name: path.split('/').pop() ?? path, detail: String((err as Error).message ?? err) }));
      }
    }
    void this.openPicked(files);
  }

  /** Branche ce qui n'existe que dans l'application Mac : fichiers du Finder et fermeture de la fenêtre. */
  async setupDesktop(): Promise<void> {
    this.announceNewVersion();
    if (!isTauri()) return;
    // vérification discrète des mises à jour, peu après le démarrage (par la première fenêtre seulement)
    if (loadSettings().autoUpdate && (await isMainWindow())) window.setTimeout(() => void this.checkForUpdates(true), 5000);
    await onFinderOpen((paths) => void this.openPaths(paths));
    const startup = await takeStartupOpens();
    if (startup.length) void this.openPaths(startup);
    // Fermer la fenêtre (⌘W, bouton rouge, ⌘Q) : le navigateur n'affiche pas « beforeunload » ici, donc on demande nous-mêmes.
    await onCloseRequested(async (prevent) => {
      if (!this.sessions.some((x) => isDirty(x))) return;
      prevent();
      if (this.closing) return; // une question est déjà à l'écran
      this.closing = true;
      try {
        if (await this.confirmCloseAll()) await destroyWindow();
      } finally {
        this.closing = false;
      }
    });
    // ⌘Q passe par ici (il ne ferme pas la fenêtre : il arrête l'application)
    await onQuitRequest(async () => {
      if (this.closing) return;
      this.closing = true;
      try {
        if (await this.confirmCloseAll()) await destroyWindow(); // l'application s'arrête avec sa dernière fenêtre
      } finally {
        this.closing = false;
      }
    });
  }

  /** Après un caviardage : l'original n'est plus récupérable ni par « Annuler », ni par les sauvegardes, ni par les copies de sécurité. */
  private async forgetOriginal(s: Session): Promise<void> {
    window.clearTimeout(s.draftTimer);
    s.history = new History(s.history.current, false); // plus d'étapes à annuler ; reste « non enregistré »
    s.noBackup = true;
    await deleteBackupsNamed(s.name).catch(() => undefined);
    await saveDraft(s.draftId, s.name, s.history.current).catch(() => undefined); // le brouillon n'a plus que la version caviardée
    this.refreshState(s);
  }

  /** Cherche (et propose d'installer) une mise à jour. `silent` : au démarrage, sans rien dire s'il n'y a rien. */
  async checkForUpdates(silent: boolean): Promise<void> {
    if (!isTauri()) return;
    // le redémarrage fermerait les autres fenêtres sans leur laisser poser leurs questions
    if (await hasOtherWindows()) return silent ? undefined : toast(t.update.otherWindows);
    const { runUpdateCheck, tauriDeps } = await import('./updater');
    const deps = await tauriDeps(() => this.saveAllDraftsNow());
    // une fenêtre a pu s'ouvrir pendant la vérification : on revérifie au moment de dire « Installer »
    const ask: typeof deps.ask = async (message, notes) => {
      if (!(await deps.ask(message, notes))) return false;
      if (!(await hasOtherWindows())) return true;
      toast(t.update.otherWindows);
      return false;
    };
    await runUpdateCheck({ ...deps, ask }, silent);
  }

  /** Avant un redémarrage (mise à jour) : le travail non enregistré est mis de côté, même si la sauvegarde automatique est réglée sur « non ». */
  private async saveAllDraftsNow(): Promise<void> {
    for (const s of this.sessions.filter((x) => isDirty(x))) {
      window.clearTimeout(s.draftTimer);
      await this.editing.flushForm(s); // la saisie en cours entre d'abord dans le document
      await saveDraft(s.draftId, s.name, s.history.current);
    }
  }

  /** Après une mise à jour : une fois, un message qui renvoie vers les nouveautés. */
  announceNewVersion(): void {
    try {
      const last = localStorage.getItem('cigale-last-version');
      localStorage.setItem('cigale-last-version', __APP_VERSION__);
      if (last && last !== __APP_VERSION__) toast(fmt(t.update.updatedTo, { version: __APP_VERSION__ }), { label: t.update.seeNews, run: () => openWhatsNew(this) });
    } catch {
      /* stockage indisponible : pas d'annonce */
    }
  }

  /** Pour chaque document modifié : « Enregistrer / Ne pas enregistrer / Annuler ». Faux si l'utilisateur annule. */
  async confirmCloseAll(): Promise<boolean> {
    await this.editing.whenIdle(); // une modification demandée à l'instant n'est peut-être pas encore comptée
    for (const s of this.sessions.filter((x) => isDirty(x))) {
      this.activate(s.id);
      const answer = await askUnsaved(s.name);
      if (answer === 'cancel') return false;
      if (answer === 'save' && !(await this.editing.save(s))) return false;
      if (answer === 'discard') await deleteDraft(s.draftId); // abandonné en connaissance de cause
    }
    return true;
  }

  /** Rouvre un fichier de la liste « Récents ». */
  async openRecent(id: string, name: string): Promise<void> {
    const handle = await recentHandle(id);
    if (!handle) {
      await this.openDialog();
      return;
    }
    let file: File | null = null;
    try {
      file = await readFromHandle(handle);
    } catch {
      file = null;
    }
    if (!file) {
      await forgetRecent(id);
      this.refreshHome();
      await showMessage(t.errors.title, fmt(t.errors.permission, { name }));
      return;
    }
    await this.openFile(file, handle, false);
  }

  private async openFile(file: File, handle: FileSystemFileHandle | undefined, quiet: boolean): Promise<void> {
    const name = file.name;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch (err) {
      await showMessage(t.errors.title, fmt(t.errors.unknown, { name, detail: String((err as Error).message ?? err) }));
      return;
    }
    if (bytes.length === 0) return void (await showMessage(t.errors.title, fmt(t.errors.empty, { name })));
    if (!hasPdfHeader(bytes)) {
      if (quiet) toast(fmt(t.toast.notPdf, { name }));
      else await showMessage(t.errors.title, fmt(t.errors.notPdf, { name }));
      return;
    }
    const ok = await this.openBytes(name, bytes, { handle });
    if (ok) void rememberFile(name, bytes.length, handle).then(() => this.refreshHome());
  }

  /** Ouvre des octets dans un nouvel onglet. `unsaved` : document créé par Cigale (extrait…), jamais enregistré. */
  async openBytes(name: string, bytes: Uint8Array, opts: { handle?: FileSystemFileHandle; unsaved?: boolean; draftId?: string } = {}): Promise<boolean> {
    const startedAt = performance.now();
    let cancelled = false;
    let password: string | undefined;
    this.showOverlay(fmt(t.loading.opening, { name }), () => {
      cancelled = true;
      handleLoad.cancel();
    });
    const handleLoad = loadPdf(bytes, {
      password: async (incorrect) => {
        const pw = await askPassword(name, incorrect);
        if (pw !== null) password = pw;
        return pw;
      },
    });
    try {
      const pdf = await handleLoad.promise;
      this.hideLoading();
      await this.addSession(name, bytes, opts, password, pdf, startedAt);
      return true;
    } catch (err) {
      this.hideLoading();
      if (cancelled || classifyPdfError(err) === 'password') {
        toast(t.loading.cancelled);
        return false;
      }
      const kind = classifyPdfError(err);
      const msg =
        kind === 'invalid'
          ? fmt(t.errors.invalid, { name })
          : kind === 'unsupportedEncryption'
            ? fmt(t.errors.unsupportedEncryption, { name })
            : fmt(t.errors.unknown, { name, detail: String((err as Error)?.message ?? err) });
      await showMessage(t.errors.title, msg);
      return false;
    }
  }

  /** Affiche le message d'attente avec Annuler ; renvoie la fonction qui règle la progression (0 à 1). */
  private showOverlay(text: string, onCancel: () => void): (fraction: number) => void {
    clear(this.loadingEl);
    const bar = h('progress', {});
    this.loadingEl.append(h('div', { class: 'loading-box' }, h('p', {}, text), bar, h('button', { id: 'loading-cancel', onclick: onCancel }, t.loading.cancel)));
    this.loadingEl.hidden = false;
    return (fraction) => {
      bar.max = 1;
      bar.value = Math.min(1, Math.max(0, fraction));
    };
  }
  private hideLoading() {
    this.loadingEl.hidden = true;
  }

  private makeList(s: Session, layout: 'list' | 'grid', pdf: import('pdfjs-dist').PDFDocumentProxy, width: number): PageList {
    return new PageList(pdf, {
      width,
      layout,
      onOpen: (page) => {
        if (layout === 'grid') this.setOrganizing(s, false);
        s.view.page = page;
      },
      onSelectionChange: (sel) => {
        s.selection = sel;
        (layout === 'list' ? s.grid : s.thumbs)?.select(sel, true);
        this.updateEditUi(s);
      },
      onMove: (pages, to) => void this.editing.move(s, pages, to),
      onContextMenu: (x, y) => this.showPageMenu(x, y),
    });
  }

  private listOf(s: Session): PageList {
    return s.organizing && s.grid ? s.grid : s.thumbs;
  }

  private async addSession(name: string, bytes: Uint8Array, opts: { handle?: FileSystemFileHandle; unsaved?: boolean; draftId?: string }, password: string | undefined, pdf: import('pdfjs-dist').PDFDocumentProxy, startedAt: number) {
    const draftId = opts.draftId ?? newDraftId();
    const settings = loadSettings();
    this.homeEl.hidden = true;
    this.workspace.hidden = false;
    this.sessions.forEach((x) => (x.view.root.hidden = true));
    const view = new DocView(pdf, settings.defaultZoom, startedAt, this.docsEl);
    void view.ready.then(() => view.hideInkLayer()); // l'encre est dessinée par Cigale : on la masque dans pdf.js
    const id = this.nextId++;
    const outline = await buildOutline(pdf, view.linkService);
    const tab = h(
      'div',
      { class: 'tab doc-tab', role: 'tab', 'data-session': id, onauxclick: (e: MouseEvent) => e.button === 1 && void this.close(id) },
      h('button', { class: 'tab-label', onclick: () => this.activate(id), title: name }, name),
      h('button', { class: 'tab-close', 'aria-label': fmt(t.tabs.close, { name }), onclick: () => void this.close(id) }, '✕'),
    );
    const session = {
      id,
      name,
      history: new History(bytes, !opts.unsaved),
      diskBytes: opts.unsaved ? null : bytes,
      password,
      handle: opts.handle,
      signedAcknowledged: false,
      selection: [],
      organizing: false,
      view,
      grid: null,
      outline,
      tab,
      annots: [],
      pendingSelect: null,
      draftId,
      releaseDraft: holdDraft(draftId),
      formModified: false,
      ink: new InkStore(),
      hasForm: false,
    } as unknown as Session;
    session.comments = new CommentsPanel(this.commentsHost(session));
    session.thumbs = this.makeList(session, 'list', pdf, PANEL_THUMB);
    this.sessions.push(session);
    this.tabsEl.append(tab);
    this.bindView(session);
    this.attachAnnotations(session, bytes);
    this.activate(id);
    // Réglage « ouvrir directement en mode stylet » : la barre d'écriture est là dès l'ouverture
    if (loadSettings().penOnOpen && this.annotTool === null) this.setAnnotTool('ink');
  }

  /** Remplace le contenu affiché par de nouveaux octets (après une opération, annuler ou rétablir). */
  private async reload(s: Session, bytes: Uint8Array, selection: number[], expectedPages?: number): Promise<void> {
    const old = { view: s.view, thumbs: s.thumbs, grid: s.grid, annotator: s.annotator };
    const state = { page: old.view.page, zoom: old.view.scaleValue, mode: old.view.viewMode, rotation: old.view.viewRotation, top: old.view.container.scrollTop, left: old.view.container.scrollLeft };
    const handle = loadPdf(bytes, { password: async () => s.password ?? null });
    const pdf = await handle.promise;
    if (expectedPages !== undefined && pdf.numPages !== expectedPages) {
      void pdf.loadingTask.destroy();
      throw new Error(t.editErrors.codes.structure);
    }
    const view = new DocView(pdf, state.zoom, performance.now(), this.docsEl);
    // Le nouvel affichage se prépare en coulisses (invisible mais mis en page) pendant que l'ancien reste à l'écran : on ne le montre
    // qu'une fois la page affichée dessiné, pour qu'il n'y ait aucun clignotement blanc après un trait, une rotation, etc.
    view.root.hidden = this.active !== s;
    if (this.active === s) view.root.style.visibility = 'hidden';
    await view.ready;
    await view.hideInkLayer();
    if (state.mode !== 'continuous') view.setViewMode(state.mode);
    if (state.rotation) view.setRotation(state.rotation);
    view.page = Math.min(state.page, view.pageCount);
    // même position de défilement qu'avant (le zoom est le même, donc la mise en page aussi) : on reste là où on travaillait
    view.container.scrollTop = state.top;
    view.container.scrollLeft = state.left;
    try {
      if (this.active === s) {
        await this.whenPageRendered(view, 1200);
        await this.whenNotWriting(old.annotator, 3000); // jamais pendant qu'un trait est en cours : le changement d'affichage le couperait
      }
    } catch (err) {
      view.destroy();
      throw err;
    }
    // Montré (ou caché si on a changé d'onglet entre-temps) selon l'onglet actif à l'instant de l'échange
    view.root.style.visibility = '';
    view.root.hidden = this.active !== s;
    s.ink.viewStale = false;
    s.view = view;
    s.selection = selection.filter((i) => i < view.pageCount);
    s.thumbs = this.makeList(s, 'list', pdf, PANEL_THUMB);
    s.thumbs.select(s.selection, true);
    s.grid = null;
    if (s.organizing) this.ensureGrid(s, pdf);
    s.outline = await buildOutline(pdf, view.linkService);
    this.bindView(s);
    old.annotator?.destroy?.();
    this.attachAnnotations(s, bytes);
    old.thumbs.destroy();
    old.grid?.destroy();
    old.grid?.el.remove();
    old.view.destroy();
    if (this.active === s) {
      this.renderPanel();
      this.showCurrentCentre(s);
      this.updatePageUi(s);
      this.updateZoomUi(s);
      s.thumbs.setCurrent(view.page);
    }
  }

  /** Se résout quand la page affichée de `view` est dessinée (ou après `ms`, pour ne jamais rester bloqué). */
  private whenPageRendered(view: DocView, ms: number): Promise<void> {
    const rendered = () => (view.viewer as unknown as { getPageView(i: number): { renderingState?: number } | undefined }).getPageView(view.page - 1)?.renderingState === 3; // 3 = terminé
    if (rendered()) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        window.clearTimeout(timer);
        view.eventBus.off('pagerendered', on);
        resolve();
      };
      const on = ({ pageNumber }: { pageNumber: number }) => pageNumber === view.page && done();
      const timer = window.setTimeout(done, ms);
      view.eventBus.on('pagerendered', on);
    });
  }

  /** Attend (au plus `ms`) la fin du trait ou du geste de gomme en cours sur l'ancien affichage. */
  private async whenNotWriting(annotator: Annotator | undefined, ms: number): Promise<void> {
    const end = performance.now() + ms;
    while (annotator?.isBusy && performance.now() < end) await new Promise((r) => setTimeout(r, 50));
  }

  private ensureGrid(s: Session, pdf = s.view.pdf) {
    if (s.grid) return;
    s.grid = this.makeList(s, 'grid', pdf, Number(this.thumbSize.value));
    s.grid.el.classList.add('organizer');
    s.grid.select(s.selection, true);
    s.grid.el.hidden = !(this.active === s && s.organizing);
    this.docsEl.append(s.grid.el);
  }

  private bindView(s: Session) {
    const view = s.view;
    const eventBus = view.eventBus;
    eventBus.on('pagechanging', ({ pageNumber }: { pageNumber: number }) => {
      if (this.active === s) this.updatePageUi(s);
      s.thumbs.setCurrent(pageNumber);
    });
    eventBus.on('scalechanging', () => this.active === s && this.updateZoomUi(s));
    eventBus.on('updatefindmatchescount', ({ matchesCount }: { matchesCount: { current: number; total: number } }) => this.active === s && this.showFindCount(matchesCount));
    eventBus.on('updatefindcontrolstate', ({ state, matchesCount }: { state: number; matchesCount: { current: number; total: number } }) => {
      if (this.active !== s) return;
      this.findInput.classList.toggle('not-found', state === 1);
      if (state === 1) this.findCount.textContent = t.find.notFound;
      else if (state === 3) this.findCount.textContent = t.find.pending;
      else this.showFindCount(matchesCount);
    });
    // zoom au pincement (tactile) et à Ctrl + molette (pavé tactile)
    const c = view.container;
    c.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey) return;
        e.preventDefault();
        view.zoomBy(Math.exp(-e.deltaY * 0.01), [e.clientX, e.clientY]);
      },
      { passive: false },
    );
    let lastDist = 0;
    const dist = (ev: TouchEvent) => Math.hypot(ev.touches[0].clientX - ev.touches[1].clientX, ev.touches[0].clientY - ev.touches[1].clientY);
    c.addEventListener('touchstart', (e) => void (e.touches.length === 2 && (lastDist = dist(e))), { passive: true });
    c.addEventListener(
      'touchmove',
      (e) => {
        if (e.touches.length !== 2 || !lastDist) return;
        const d = dist(e);
        const ratio = d / lastDist;
        if (Math.abs(ratio - 1) < 0.01) return;
        e.preventDefault();
        lastDist = d;
        view.zoomBy(ratio, [(e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2]);
      },
      { passive: false },
    );
    c.addEventListener('touchend', () => (lastDist = 0), { passive: true });
  }

  // ───────────────────────── onglets et vues ─────────────────────────

  showHome(): void {
    this.homeEl.hidden = false;
    this.workspace.hidden = true;
    this.tabsEl.querySelectorAll('.tab').forEach((el) => el.classList.remove('active'));
    this.tabsEl.querySelector('.home-tab')?.classList.add('active');
    this.root.dataset.view = 'home';
    document.title = `${t.app.name} — ${t.app.tagline}`;
    this.refreshHome();
  }

  refreshHome(): void {
    const fresh = buildHome(this);
    this.homeEl.replaceWith(fresh);
    this.homeEl = fresh;
    this.homeEl.hidden = this.root.dataset.view !== 'home';
  }

  activate(id: number): void {
    const s = this.sessions.find((x) => x.id === id);
    if (!s) return;
    this.active = s;
    this.homeEl.hidden = true;
    this.workspace.hidden = false;
    this.root.dataset.view = 'viewer';
    this.sessions.forEach((x) => {
      x.view.root.hidden = x !== s;
      if (x.grid) x.grid.el.hidden = !(x === s && x.organizing);
    });
    this.tabsEl.querySelectorAll('.tab').forEach((el) => el.classList.toggle('active', el === s.tab));
    this.closeFind();
    this.renderPanel();
    this.updatePageUi(s);
    this.updateZoomUi(s);
    this.viewSelect.value = s.view.viewMode;
    this.setBadge(s.annots);
    this.syncStyleUi();
    this.updateFormBanner(s);
    this.showCurrentCentre(s);
    this.refreshState(s);
    s.view.viewer.update();
    if (!s.organizing) s.view.container.focus({ preventScroll: true });
  }

  /** Affiche soit le document, soit la grille « Organiser les pages ». */
  private showCurrentCentre(s: Session) {
    s.view.root.hidden = this.active !== s || s.organizing;
    if (s.grid) s.grid.el.hidden = !(this.active === s && s.organizing);
    this.workspace.classList.toggle('organizing', s.organizing);
    this.thumbSize.hidden = !s.organizing;
    this.editButtons['btn-organize'].classList.toggle('on', s.organizing);
    this.editButtons['btn-organize'].setAttribute('aria-pressed', String(s.organizing));
    this.editButtons['btn-organize'].title = s.organizing ? t.pages.backToViewer : t.pages.organize;
  }

  private toggleOrganize() {
    if (this.active) this.setOrganizing(this.active, !this.active.organizing);
  }

  private setOrganizing(s: Session, on: boolean) {
    s.organizing = on;
    if (on) s.annotator.select(null);
    if (on) this.ensureGrid(s);
    this.showCurrentCentre(s);
    if (!on) s.view.viewer.update();
    this.updateEditUi(s);
  }

  /** Ferme tous les documents, un par un ; on s'arrête si l'utilisateur annule une question. */
  private async closeAll(): Promise<void> {
    for (const s of [...this.sessions]) if (!(await this.close(s.id))) return;
  }

  /** Faux si le document est resté ouvert (question annulée, enregistrement refusé). */
  async close(id: number): Promise<boolean> {
    const i = this.sessions.findIndex((x) => x.id === id);
    if (i < 0) return true;
    const s = this.sessions[i];
    await this.editing.whenIdle(); // une modification demandée à l'instant n'est peut-être pas encore comptée
    if (!this.sessions.includes(s)) return true; // déjà fermé entre-temps
    if (isDirty(s)) {
      this.activate(s.id);
      if (isTauri()) await focusWindow(); // avec plusieurs fenêtres, la question doit être visible
      const answer = await askUnsaved(s.name);
      if (answer === 'cancel') return false;
      if (answer === 'save' && !(await this.editing.save(s))) return false;
    }
    window.clearTimeout(s.draftTimer);
    void deleteDraft(s.draftId); // fermé en connaissance de cause (enregistré ou abandonné)
    const at = this.sessions.indexOf(s); // les onglets ont pu changer pendant les questions
    if (at < 0) return true;
    this.sessions.splice(at, 1);
    s.releaseDraft();
    s.annotator.destroy();
    s.thumbs.destroy();
    s.grid?.destroy();
    s.grid?.el.remove();
    s.view.destroy();
    s.tab.remove();
    if (this.active === s) {
      this.active = null;
      const next = this.sessions[Math.min(at, this.sessions.length - 1)];
      if (next) this.activate(next.id);
      else {
        this.updateEditUi(null);
        this.setAnnotTool(null);
        this.setBadge([]);
        this.showHome();
      }
    }
    return true;
  }

  // ───────────────────────── commentaires ─────────────────────────

  private buildAnnotBar() {
    const mk = (tool: Tool, iconName: IconName) => {
      const b = this.iconButton(`tool-${tool}`, t.annot.tools[tool], iconName, () => this.setAnnotTool(tool));
      b.setAttribute('aria-pressed', 'false');
      this.toolButtons[tool] = b;
      return b;
    };
    const stampBtn = mk('stamp', 'stamp');
    stampBtn.onclick = () => {
      this.setAnnotTool('stamp');
      showMenu(
        Object.entries(STAMPS).map(([key]) => ({ id: `stamp-${key}`, label: t.annot.stamps[key as keyof typeof t.annot.stamps], run: () => ((this.annotStyle.stamp = key), this.pushStyle()) })),
        stampBtn,
      );
    };
    for (const color of COLORS) {
      const b = h('button', { type: 'button', class: 'swatch', title: `${t.annot.color} : ${color.name}`, 'aria-label': color.name, 'data-color': color.name, onclick: () => this.setColor(color.rgb) });
      b.style.background = rgbToCss(color.rgb);
      this.swatches.push(b);
    }
    for (const w of [1, 2, 3, 5, 8]) this.widthSelect.append(h('option', { value: String(w) }, `${w} pt`));
    for (const z of [10, 12, 14, 18, 24, 32]) this.sizeSelect.append(h('option', { value: String(z) }, `${z} pt`));
    this.widthSelect.value = String(this.annotStyle.width);
    this.sizeSelect.value = String(this.annotStyle.fontSize);
    for (const k of Object.keys(PENS) as PenKind[]) this.penSelect.append(h('option', { value: k }, t.annot.pens[k]));
    this.penSelect.value = this.annotStyle.pen;
    this.penSelect.onchange = () => this.choosePen(this.penSelect.value as PenKind);
    this.widthSelect.onchange = () => {
      this.annotStyle.width = Number(this.widthSelect.value);
      this.pushStyle({ width: this.annotStyle.width });
    };
    this.sizeSelect.onchange = () => {
      this.annotStyle.fontSize = Number(this.sizeSelect.value);
      this.pushStyle({ fontSize: this.annotStyle.fontSize });
    };
    this.annotBar.append(
      mk('select', 'pointer'),
      mk('redact', 'redact'),
      mk('clip', 'region'),
      mk('sign', 'sign'),
      mk('image', 'image'),
      h('span', { class: 'sep' }),
      mk('highlight', 'highlight'),
      mk('underline', 'underline'),
      mk('strikeout', 'strikeout'),
      h('span', { class: 'sep' }),
      mk('note', 'note'),
      mk('freetext', 'text'),
      mk('ink', 'pen'),
      this.penSelect,
      this.favBox,
      this.favAdd,
      this.rulerBtn,
      mk('eraser', 'eraser'),
      mk('lasso', 'lasso'),
      mk('rect', 'rect'),
      mk('ellipse', 'ellipse'),
      mk('line', 'line'),
      mk('arrow', 'arrow'),
      stampBtn,
      h('span', { class: 'sep' }),
      ...this.swatches,
      this.customSwatch,
      this.widthSelect,
      this.sizeSelect,
      h('span', { class: 'spacer' }),
      this.redactApplyBtn,
    );
    this.toolButtons.sign.onclick = () => void this.chooseSignature();
    this.toolButtons.image.onclick = () => void this.chooseImage();
  }

  /** Pose une image (collée) au milieu de la page affichée, sélectionnée pour qu'on puisse la déplacer ou la redimensionner. */
  async pasteImage(file: File): Promise<boolean> {
    const s = this.active;
    if (!s) return false;
    try {
      const img = await prepareImage(file);
      const page = Math.min(Math.max(s.view.page - 1, 0), s.view.pageCount - 1);
      const [x0, y0, x1, y1] = (await s.view.pdf.getPage(page + 1)).view;
      const pw = Math.abs(x1 - x0);
      const ph = Math.abs(y1 - y0);
      const k = Math.min(0.75, (pw * 0.6) / img.width, (ph * 0.6) / img.height); // jamais plus grande que 60 % de la page, ni en largeur ni en hauteur
      const w = img.width * k;
      const hgt = img.height * k;
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      this.setAnnotTool('select'); // l'image collée sera sélectionnée après l'ajout
      return await this.editing.addAnnots(s, [{ kind: 'image', page, color: [0, 0, 0], fill: null, opacity: 1, width: 0, contents: '', rect: [cx - w / 2, cy - hgt / 2, cx + w / 2, cy + hgt / 2], image: img.bytes }]);
    } catch {
      toast(t.annot.imageFailed);
      return false;
    }
  }

  /** Bouton « Coller une image » (là où Ctrl+V n'existe pas, comme l'iPad) : lit l'image du presse-papiers. */
  private async pasteImageFromClipboard() {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((x) => x.startsWith('image/'));
        if (type) {
          await this.pasteImage(new File([await item.getType(type)], 'image', { type }));
          return;
        }
      }
    } catch {
      /* refusé ou indisponible */
    }
    toast(t.annot.pasteNone);
  }

  /** Outil « Image » : choisir une image, puis cliquer sur la page pour la poser. */
  private async chooseImage() {
    const file = await pickImageFile();
    if (!file) return;
    try {
      const img = await prepareImage(file);
      this.sessions.forEach((x) => (x.annotator.image = img));
      this.image = img;
      this.setAnnotTool('image');
      toast(t.annot.imageHint);
    } catch {
      toast(t.annot.imageFailed);
    }
  }

  /** Outil « Signer » : choisir (dessiner, taper, importer) une signature, puis cliquer sur la page pour la poser. */
  private async chooseSignature() {
    const img = await askSignature();
    if (!img) return;
    this.sessions.forEach((x) => (x.annotator.signature = img));
    this.signature = img;
    this.setAnnotTool('sign');
    toast(t.sign.placeHint);
  }

  /** Bouton « Stylet » : ouvre d'un clic toute l'interface d'écriture (stylos, gomme, règle, lasso, couleurs) sur le document ouvert ; un 2ᵉ clic la referme. */
  private togglePenMode() {
    this.setAnnotTool(this.annotTool === 'ink' || this.annotTool === 'eraser' || this.annotTool === 'lasso' ? null : 'ink');
  }

  private toggleCommentMode() {
    this.setAnnotTool(this.annotTool === null ? 'select' : null);
  }

  private setAnnotTool(tool: Tool | null) {
    this.rememberPen(); // avant de changer d'outil : on garde la couleur du stylo qu'on quitte
    this.annotTool = tool;
    if (tool === 'ink') {
      this.annotStyle.color = this.penColors[this.annotStyle.pen]; // chaque stylo retrouve sa couleur et son épaisseur
      this.annotStyle.width = this.penWidths[this.annotStyle.pen];
    } else if (tool && tool !== 'select' && tool !== 'eraser') this.annotStyle.color = this.toolColors[tool] ?? COLORS[3].rgb; // chaque outil retrouve sa couleur (rouge par défaut)
    this.sessions.forEach((x) => (x.annotator.style = this.annotStyle));
    this.annotBar.hidden = tool === null;
    this.editButtons['btn-comment']?.classList.toggle('on', tool !== null);
    this.workspace.querySelector('#btn-comment')?.classList.toggle('on', tool !== null);
    const writing = tool === 'ink' || tool === 'eraser' || tool === 'lasso';
    this.workspace.querySelector('#btn-pen')?.classList.toggle('on', writing);
    this.workspace.querySelector('#btn-pen')?.setAttribute('aria-pressed', String(writing));
    for (const [name, b] of Object.entries(this.toolButtons)) {
      b.classList.toggle('on', name === tool);
      b.setAttribute('aria-pressed', String(name === tool));
    }
    this.sessions.forEach((x) => x.annotator.setTool(tool));
    if (tool !== null && this.active) this.active.view.container.focus({ preventScroll: true });
    this.syncStyleUi();
  }

  /** Applique la couleur ou l'épaisseur au commentaire sélectionné, sinon aux prochains. */
  private pushStyle(patch: { width?: number; fontSize?: number; color?: Rgb } = {}) {
    this.sessions.forEach((x) => (x.annotator.style = this.annotStyle));
    const s = this.active;
    const sel = s?.annotator.selection;
    if (s && sel && Object.keys(patch).length) {
      const p: Record<string, unknown> = { ...patch };
      if (patch.width !== undefined && ['highlight', 'freetext', 'note', 'stamp'].includes(sel.kind)) delete p.width;
      if (patch.fontSize !== undefined && sel.kind !== 'freetext') delete p.fontSize;
      if (Object.keys(p).length) void this.editing.updateAnnot(s, sel.id, p);
    }
    this.syncStyleUi();
  }

  /** Bandeau « formulaire » : indication, puis bouton « Valider la saisie » dès que des champs sont remplis. */
  private updateFormBanner(s: Session | null) {
    const b = this.formBanner;
    if (!s || this.active !== s || !s.hasForm || this.formDismissed.has(s.id)) {
      b.hidden = true;
      return;
    }
    b.hidden = false;
    b.replaceChildren(
      ...[
        h('span', {}, s.formModified ? t.form.pending : t.form.hint),
        s.formModified ? h('button', { class: 'primary', id: 'form-commit', type: 'button', onclick: () => void this.editing.flushForm(s) }, t.form.commit) : null,
        h('button', { class: 'link', id: 'form-close', type: 'button', onclick: () => (this.formDismissed.add(s.id), this.updateFormBanner(s)) }, t.form.close),
      ].filter((x): x is HTMLElement => x !== null),
    );
  }

  private setBadge(list: Annot[]) {
    const n = list.filter((a) => !a.replyTo).length;
    this.commentsBadge.textContent = String(n);
    this.commentsBadge.hidden = n === 0;
    this.redactApplyBtn.hidden = !list.some((a) => a.kind === 'redact');
  }

  private penLabel(f: PenFavorite): string {
    return `${t.annot.pens[f.pen]} · ${f.width} pt`;
  }

  /** Les stylos favoris : un clic reprend le type, la couleur et l'épaisseur. */
  private renderFavorites() {
    const favs = loadSettings().penFavorites;
    this.favBox.replaceChildren(
      ...favs.map((f, i) => {
        const b = h('button', { type: 'button', class: 'pen-fav', 'data-index': String(i), title: this.penLabel(f), 'aria-label': this.penLabel(f), onclick: () => this.applyFavorite(f) });
        b.style.setProperty('--c', rgbToCss(f.color));
        b.dataset.pen = f.pen;
        return b;
      }),
    );
  }

  private applyFavorite(f: PenFavorite) {
    this.rememberPen();
    this.annotStyle.pen = f.pen;
    this.annotStyle.color = [...f.color] as Rgb;
    this.annotStyle.width = f.width;
    this.rememberPen();
    this.pushStyle();
  }

  /** Choisit un stylo (liste de la barre du haut ou barre flottante) : il retrouve sa couleur et son épaisseur ; l'outil d'écriture s'active. */
  private choosePen(kind: PenKind) {
    this.rememberPen();
    this.annotStyle.pen = kind;
    this.annotStyle.color = this.penColors[kind];
    this.annotStyle.width = this.penWidths[kind];
    if (this.annotTool !== 'ink') this.setAnnotTool('ink');
    else this.pushStyle();
  }

  private toggleRuler() {
    const s = this.active;
    if (!s) return;
    s.ink.ruler.visible = !s.ink.ruler.visible;
    s.annotator.syncRuler();
    this.syncStyleUi();
  }

  private openFavoritesMenu(anchor: HTMLElement = this.favAdd) {
    const prefs = loadSettings();
    const same = (a: PenFavorite, b: PenFavorite) => a.pen === b.pen && a.width === b.width && a.color.every((c, i) => Math.abs(c - b.color[i]) < 0.01);
    const current: PenFavorite = { pen: this.annotStyle.pen, color: [...this.annotStyle.color] as Rgb, width: this.annotStyle.width };
    showMenu(
      [
        {
          id: 'fav-save',
          label: t.annot.favSave,
          run: () => {
            if (prefs.penFavorites.some((f) => same(f, current))) return toast(t.annot.favExists);
            const list = [...prefs.penFavorites, current];
            if (list.length > 6) {
              list.shift();
              toast(t.annot.favFull);
            }
            saveSettings({ ...prefs, penFavorites: list });
            this.renderFavorites();
          },
        },
        ...prefs.penFavorites.map((f, i) => ({
          id: `fav-del-${i}`,
          label: fmt(t.annot.favRemove, { name: this.penLabel(f) }),
          separatorBefore: i === 0,
          run: () => {
            saveSettings({ ...prefs, penFavorites: prefs.penFavorites.filter((_, k) => k !== i) });
            this.renderFavorites();
          },
        })),
      ],
      anchor,
    );
  }

  /** Garde la couleur et l'épaisseur du stylo qu'on quitte. */
  private rememberPen() {
    if (this.annotTool === 'ink') {
      this.penColors[this.annotStyle.pen] = this.annotStyle.color;
      this.penWidths[this.annotStyle.pen] = this.annotStyle.width;
    }
  }

  private setColor(rgb: Rgb) {
    this.annotStyle.color = rgb;
    if (this.annotTool === 'ink') this.penColors[this.annotStyle.pen] = rgb;
    else if (this.annotTool && this.annotTool !== 'select') this.toolColors[this.annotTool] = rgb;
    this.pushStyle({ color: rgb });
  }

  private syncStyleUi() {
    const sel = this.active?.annotator.selection;
    const color = sel?.color ?? this.annotStyle.color;
    this.swatches.forEach((b, i) => b.classList.toggle('on', COLORS[i].rgb.every((c, k) => Math.abs(c - color[k]) < 0.01)));
    syncCustomButton(this.customSwatch, color);
    const tool = this.annotTool;
    if (tool === 'ink') {
      // les épaisseurs proposées dépendent du stylo
      const widths = PENS[this.annotStyle.pen].widths;
      if (this.widthSelect.dataset.pen !== this.annotStyle.pen) {
        this.widthSelect.replaceChildren(...widths.map((w) => h('option', { value: String(w) }, `${w} pt`)));
        this.widthSelect.dataset.pen = this.annotStyle.pen;
      }
    } else if (this.widthSelect.dataset.pen) {
      this.widthSelect.replaceChildren(...[1, 2, 3, 5, 8].map((w) => h('option', { value: String(w) }, `${w} pt`)));
      delete this.widthSelect.dataset.pen;
    }
    this.penSelect.value = this.annotStyle.pen;
    this.penSelect.hidden = tool !== 'ink';
    this.favBox.hidden = this.favAdd.hidden = tool !== 'ink';
    if (tool === 'ink') this.renderFavorites();
    this.rulerBtn.hidden = tool !== 'ink';
    this.rulerBtn.classList.toggle('on', !!this.active?.ink.ruler.visible);
    this.rulerBtn.setAttribute('aria-pressed', String(!!this.active?.ink.ruler.visible));
    this.widthSelect.hidden = tool === 'eraser' || tool === 'lasso';
    [...this.swatches, this.customSwatch].forEach((b) => (b.hidden = tool === 'eraser' || tool === 'lasso'));
    this.widthSelect.value = String(sel && sel.width ? Math.round(sel.width) : this.annotStyle.width);
    this.sizeSelect.value = String(sel?.fontSize ?? this.annotStyle.fontSize);
    this.sizeSelect.hidden = !(tool === 'freetext' || sel?.kind === 'freetext');
    // Barre flottante : elle remplace les commandes d'écriture de la barre du haut
    const dockOn = !!this.active && loadSettings().floatingBar && (tool === 'ink' || tool === 'eraser' || tool === 'lasso');
    if (dockOn) {
      for (const el of [this.penSelect, this.favBox, this.favAdd, this.rulerBtn, this.widthSelect, ...this.swatches, this.customSwatch]) el.hidden = true;
    }
    this.penDock?.show(dockOn);
    if (dockOn) this.penDock.sync();
  }

  private annotHost(s: Session): AnnotHost {
    return {
      add: (drafts) => this.editing.addAnnots(s, drafts).then(() => undefined),
      update: (id, patch, label) => this.editing.updateAnnot(s, id, patch, label).then(() => undefined),
      remove: (ids) => this.editing.removeAnnots(s, ids).then(() => undefined),
      switchTool: (tool) => this.setAnnotTool(tool),
      updateMany: (items) => this.editing.updateAnnots(s, items).then(() => undefined),
      selected: (id) => {
        s.comments.update(s.annots, id);
        this.syncStyleUi();
      },
      notify: (m) => toast(m),
      inkAction: (action, label) => this.editing.recordInk(s, action, label),
      region: (page, rect) => {
        this.setAnnotTool('select');
        void this.editing.settleView(s).then(() => openRegionDialog(this.toolsHost(), s, page, rect)); // l'écriture doit être dans l'affichage avant le rendu
      },
    };
  }

  /** « Exporter les commentaires… » : Word ou Markdown, groupés par page ; rien n'est créé s'il n'y a aucun commentaire. */
  private async exportComments(): Promise<void> {
    const s = this.active;
    if (!s) return;
    if (isDirtyForm(s)) await this.editing.flushForm(s);
    openExportCommentsDialog(s);
  }

  private commentsHost(s: Session) {
    return {
      select: (a: Annot) => {
        if (this.annotTool !== 'select') this.setAnnotTool('select');
        if (s.organizing) this.setOrganizing(s, false);
        s.annotator.select(a.id, false);
        s.comments.update(s.annots, a.id);
        s.view.viewer.scrollPageIntoView({ pageNumber: a.page + 1, destArray: [null, { name: 'XYZ' }, Math.max(0, a.rect[0] - 30), a.rect[3] + 60, null] });
        this.syncStyleUi();
      },
      exportAll: () => void this.exportComments(),
      edit: (id: string, text: string) => void this.editing.updateAnnot(s, id, { contents: text }),
      remove: (id: string) => void this.editing.removeAnnots(s, [id]),
      reply: (parentId: string, page: number, text: string) => {
        const parent = s.annots.find((a) => a.id === parentId);
        const [x, , , y] = parent?.rect ?? [20, 20, 44, 44];
        void this.editing.addAnnots(s, [{ kind: 'note', page, color: [1, 0.85, 0.2], fill: null, opacity: 1, width: 1, contents: text, rect: [x, y - 24, x + 24, y], replyTo: parentId }], 'reply');
      },
    };
  }

  /** Crée le calque de commentaires de la vue courante de la session et relit la liste des commentaires. */
  private attachAnnotations(s: Session, bytes: Uint8Array) {
    const annotator = new Annotator(s.view, this.annotHost(s), s.ink);
    annotator.style = this.annotStyle;
    annotator.signature = this.signature;
    annotator.image = this.image;
    annotator.setTool(this.annotTool);
    s.annotator = annotator;
    const view = s.view;
    // Formulaire : savoir quand des champs sont remplis, et si le document en a
    s.formModified = false;
    s.hasForm = false;
    const formChanged = () => {
      if (s.view !== view || s.formModified) return;
      s.formModified = true;
      this.refreshState(s);
      this.updateFormBanner(s);
    };
    (view.pdf.annotationStorage as unknown as { onSetModified: (() => void) | null }).onSetModified = formChanged;
    // pdf.js ne signale que la PREMIÈRE saisie : chaque frappe suivante doit aussi relancer la sauvegarde automatique
    const typed = (e: Event) => {
      if (s.view !== view || !(e.target as HTMLElement).closest?.('.annotationLayer')) return;
      if (s.formModified) this.scheduleDraft(s);
      else formChanged();
    };
    view.container.addEventListener('input', typed);
    view.container.addEventListener('change', typed);
    void hasFormFields(view.pdf).then((has) => {
      if (s.view !== view) return;
      s.hasForm = has;
      this.updateFormBanner(s);
    });
    void listMarksOp(bytes, s.password, view.pageCount).promise.then(
      (marks) => {
        if (s.view !== view) return; // un rechargement plus récent a pris le relais
        // L'écriture manuscrite (annotations d'encre de Cigale) vit dans le modèle d'encre, pas dans la liste des commentaires.
        s.ink.model.reset(strokesFromAnnots(marks.annots));
        // le modèle vient d'être relu de ces octets : ils contiennent exactement cette encre (versions de référence remises à zéro)
        if (s.history.current === bytes) s.history.replaceCurrent(bytes, new Map());
        const list = marks.annots.filter((a) => !(a.kind === 'ink' && a.pen));
        if (marks.inkLegacy && !s.ink.migrated) {
          // fichier d'une ancienne version (ou passé par un autre logiciel) : l'encre n'est pas dans son calque → on la range puis on recharge
          s.ink.migrated = true;
          void this.editing.migrateInk(s);
        }
        s.annots = list;
        annotator.setAnnots(list);
        annotator.refreshInk();
        if (s.pendingSelect && list.some((a) => a.id === s.pendingSelect)) annotator.select(s.pendingSelect, false);
        s.pendingSelect = null;
        s.comments.update(list, annotator.selection?.id ?? null);
        this.setBadge(list);
        this.syncStyleUi();
      },
      () => {
        if (s.view !== view) return;
        // lecture impossible (fichier très abîmé) : on laisse écrire quand même ; si le document ne peut pas être réécrit, l'enregistrement le dira
        s.ink.model.reset([]);
        annotator.setAnnots([]);
      },
    );
  }

  // ───────────────────────── modifications et enregistrement ─────────────────────────

  private async withActive(fn: (s: Session) => Promise<unknown>) {
    if (this.active) await fn(this.active);
  }

  private async undo() {
    if (this.active) await this.editing.undo(this.active);
  }
  private async redo() {
    if (this.active) await this.editing.redo(this.active);
  }
  private async print() {
    if (this.active) await this.editing.settleView(this.active);
    if (this.active) await printDocument(this.active, (text, onCancel) => this.showOverlay(text, onCancel), () => this.hideLoading());
  }
  private async save() {
    if (this.active) await this.editing.save(this.active);
  }
  private async saveAs() {
    if (this.active) await this.editing.saveAs(this.active);
  }

  /** Met à jour tout ce qui dépend de l'état du document : modifié, annuler/rétablir, sélection. */
  private refreshState(s: Session) {
    this.scheduleDraft(s);
    s.tab.classList.toggle('dirty', isDirty(s));
    s.tab.querySelector('.tab-label')!.textContent = s.name;
    if (this.active !== s) return;
    document.title = `${isDirty(s) ? '• ' : ''}${s.name} — ${t.app.name}`;
    this.updateEditUi(s);
    if (isDirty(s)) this.setStatus(t.status.dirty, 'dirty');
    else this.setStatus(s.diskBytes && s.handle ? fmt(t.status.saved, { time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) }) : '', 'saved');
  }

  /** Sauvegarde automatique : 2 s après la dernière modification (et tout de suite quand la page est masquée). */
  private scheduleDraft(s: Session, now = false) {
    window.clearTimeout(s.draftTimer);
    if (!isDirty(s)) {
      void deleteDraft(s.draftId);
      return;
    }
    if (!loadSettings().autosave) return;
    // l'encre écrite à la main entre d'abord dans les octets (sans recharger l'affichage), puis la copie de secours est gardée
    // (la copie prend un instant : si le document a été enregistré ou fermé entre-temps, elle n'a plus lieu d'être)
    const write = () => void this.editing.bytesForDraft(s).then((bytes) => {
      if (bytes && isDirty(s) && this.sessions.includes(s)) return saveDraft(s.draftId, s.name, bytes);
    });
    if (now) write();
    else s.draftTimer = window.setTimeout(write, 2000);
  }

  /** Vrai (avec un message) si une autre fenêtre a repris ce travail depuis l'affichage de l'accueil. */
  async draftTaken(id: string): Promise<boolean> {
    if (this.hasDraft(id) || !(await isDraftHeld(id))) return false;
    toast(t.home.resumeElsewhere);
    this.refreshHome();
    return true;
  }

  /** Rouvre un travail sauvegardé automatiquement, comme document non enregistré. */
  async resumeDraft(id: string, name: string): Promise<void> {
    if (await this.draftTaken(id)) return;
    const bytes = await readDraft(id);
    if (!bytes) {
      toast(t.home.resumeGone);
      await deleteDraft(id);
      this.refreshHome();
      return;
    }
    // Pas de lien avec le fichier d'origine (il a pu changer depuis) : « Enregistrer » demandera où écrire.
    // Le document garde l'identifiant de sa sauvegarde : elle n'est supprimée qu'à l'enregistrement ou à la fermeture.
    if (await this.openBytes(name, bytes, { unsaved: true, draftId: id })) this.refreshHome();
  }

  /** Cette sauvegarde appartient-elle à un document ouvert en ce moment ? (elle n'est alors pas proposée dans « Reprendre ») */
  hasDraft(id: string): boolean {
    return this.sessions.some((x) => x.draftId === id);
  }

  /** Réglage « sauvegarde automatique » : décoché, tout ce qui était gardé est effacé tout de suite. */
  async autosaveChanged(enabled: boolean): Promise<void> {
    if (enabled) return void this.sessions.forEach((x) => this.scheduleDraft(x));
    this.sessions.forEach((x) => window.clearTimeout(x.draftTimer));
    for (const d of await listDrafts()) await deleteDraft(d.id);
  }

  private setStatus(text: string, kind: string) {
    this.statusEl.textContent = text;
    this.statusEl.dataset.kind = kind;
  }

  private updateEditUi(s: Session | null) {
    if (this.penDock?.visible) this.penDock.sync(); // annuler / rétablir grisés ou non
    const n = s?.selection.length ?? 0;
    // pivoter, dupliquer, extraire : s'appliquent à la sélection, sinon à la page affichée ; supprimer exige une sélection
    for (const id of ['btn-rot-left', 'btn-rot-right', 'btn-rot-more', 'btn-duplicate', 'btn-extract']) this.editButtons[id].disabled = !s;
    this.editButtons['btn-delete'].disabled = n === 0;
    const undo = this.workspace.querySelector<HTMLButtonElement>('#btn-undo')!;
    const redo = this.workspace.querySelector<HTMLButtonElement>('#btn-redo')!;
    undo.disabled = !s?.history.canUndo;
    redo.disabled = !s?.history.canRedo;
    undo.title = s?.history.canUndo ? fmt(t.pages.undoWith, { label: s.history.undoLabel }) : t.pages.nothingToUndo;
    redo.title = s?.history.canRedo ? fmt(t.pages.redoWith, { label: s.history.redoLabel }) : t.pages.nothingToRedo;
    this.workspace.querySelector('#btn-save')?.classList.toggle('on', !!(s && isDirty(s)));
    this.selectionInfo.textContent = s?.organizing ? (n === 0 ? t.pages.selected.none : plural(n, t.pages.selected)) : '';
  }

  // ───────────────────────── panneau, zoom, pages ─────────────────────────

  private togglePanel() {
    this.leftPanel.classList.toggle('collapsed');
  }

  private setPanelTab(tab: 'thumbnails' | 'bookmarks' | 'comments') {
    this.panelTab = tab;
    this.leftPanel.querySelectorAll('.panel-tabs button').forEach((b) => b.classList.toggle('active', b.id === `panel-tab-${tab}`));
    this.leftPanel.querySelectorAll('.panel-tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.id === `panel-tab-${tab}`)));
    this.renderPanel();
  }

  private renderPanel() {
    this.panelBody.replaceChildren();
    const s = this.active;
    if (!s) return;
    this.panelBody.append(this.panelTab === 'thumbnails' ? s.thumbs.el : this.panelTab === 'bookmarks' ? s.outline : s.comments.el);
    if (this.panelTab === 'thumbnails') s.thumbs.setCurrent(s.view.page);
  }

  private goRelative(delta: number) {
    const v = this.active?.view;
    if (!v) return;
    v.page = v.page + delta * (v.viewer.spreadMode === 1 ? 2 : 1);
  }

  private zoomStep(dir: 1 | -1) {
    const v = this.active?.view;
    if (v) v.setZoom(stepZoom(v.scale, dir));
  }

  private updatePageUi(s: Session) {
    this.pageInput.value = String(s.view.page);
    this.pageInput.max = String(s.view.pageCount);
    this.pageCount.textContent = fmt(t.toolbar.pageOf, { total: s.view.pageCount });
  }

  private updateZoomUi(s: Session) {
    const preset = s.view.scaleValue;
    if ((FIT_VALUES as readonly string[]).includes(preset)) {
      this.zoomSelect.value = preset;
    } else {
      this.customZoomOption.textContent = formatZoom(s.view.scale);
      this.customZoomOption.value = 'custom';
      this.zoomSelect.value = 'custom';
      const exact = ZOOM_OPTIONS.find((z) => Math.abs(z - s.view.scale) < 0.005);
      if (exact) this.zoomSelect.value = String(exact);
    }
    // texte lisible même quand une valeur « ajustée » est active
    this.zoomSelect.title = `${t.toolbar.zoom} : ${formatZoom(s.view.scale)}`;
  }

  private toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void this.root.requestFullscreen?.();
  }

  // ───────────────────────── recherche ─────────────────────────

  private toggleFind() {
    if (this.findBar.hidden) this.openFind();
    else this.closeFind();
  }

  private openFind() {
    if (!this.active) return;
    if (this.active.organizing) this.setOrganizing(this.active, false);
    this.findBar.hidden = false;
    this.findInput.focus();
    this.findInput.select();
    if (this.findInput.value) this.runFind(false);
  }

  private closeFind() {
    if (this.findBar.hidden) return;
    this.findBar.hidden = true;
    this.findCount.textContent = '';
    this.findInput.classList.remove('not-found');
    this.sessions.forEach((s) => s.view.clearFind());
    this.active?.view.container.focus({ preventScroll: true });
  }

  private runFind(again: boolean, backwards = false) {
    const v = this.active?.view;
    if (!v) return;
    const query = this.findInput.value;
    if (!query) {
      v.clearFind();
      this.findCount.textContent = '';
      return;
    }
    v.find(query, { caseSensitive: this.findCase.checked, matchDiacritics: this.findAccents.checked, again, backwards });
  }

  private showFindCount(m: { current: number; total: number }) {
    this.findCount.textContent = m.total > 0 ? fmt(t.find.count, { current: m.current, total: m.total }) : t.find.notFound;
  }
}
