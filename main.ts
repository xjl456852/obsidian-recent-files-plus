import {
  addIcon,
  App,
  ItemView,
  Keymap,
  Menu,
  Notice,
  PaneType,
  Plugin,
  PluginSettingTab,
  setIcon,
  setTooltip,
  Setting,
  TAbstractFile,
  TFile,
  WorkspaceLeaf,
} from 'obsidian';

import { getApiSafe } from 'front-matter-plugin-api-provider';

interface FilePath {
  path: string;
  basename: string;
  mtime: number;
}

interface BookmarkedFile {
  ctime: number;
  path: string;
  type: string;
}

interface RecentFilesData {
  recentFiles: FilePath[];
  omittedPaths: string[];
  omittedTags: string[];
  omitBookmarks: boolean;
  updateOn: 'file-edit' | 'file-open';
  maxLength?: number;
}

const defaultMaxLength: number = 50;

const DEFAULT_DATA: RecentFilesData = {
  recentFiles: [],
  omittedPaths: [],
  omittedTags: [],
  updateOn: 'file-open',
  omitBookmarks: false,
};

const RecentFilesListViewType = 'recent-files';

class RecentFilesListView extends ItemView {
  private readonly plugin: RecentFilesPlugin;
  private readonly data: RecentFilesData;

  private searchInput: HTMLInputElement;
  private childrenEl: HTMLElement;

  constructor(
    leaf: WorkspaceLeaf,
    plugin: RecentFilesPlugin,
    data: RecentFilesData,
  ) {
    super(leaf);

    this.plugin = plugin;
    this.data = data;
  }

  public async onOpen(): Promise<void> {
    this.render();
  }

  public getViewType(): string {
    return RecentFilesListViewType;
  }

  public getDisplayText(): string {
    return 'Recent Files';
  }

  public getIcon(): string {
    return 'clock';
  }

  public onPaneMenu(menu: Menu): void {
    menu
      .addItem((item) => {
        item
          .setTitle('Clear list')
          .setIcon('sweep')
          .onClick(async () => {
            this.data.recentFiles = [];
            await this.plugin.saveData();
            this.redraw();
          });
      })
      .addItem((item) => {
        item
          .setTitle('Close')
          .setIcon('cross')
          .onClick(() => {
            this.app.workspace.detachLeavesOfType(RecentFilesListViewType);
          });
      });
  }

  public readonly redraw = (): void => {
    this.redrawFiles();
  }

  private render(): void {
    const rootEl = createDiv({ cls: 'nav-folder mod-root recent-files-view' });
    const searchContainer = rootEl.createDiv({ cls: 'recent-files-search-container' });

    this.searchInput = searchContainer.createEl('input', {
      type: 'text',
      placeholder: 'Search recent files...',
      cls: 'recent-files-search-input'
    });

    this.searchInput.addEventListener('input', () => {
      this.redrawFiles();
    });

    this.childrenEl = rootEl.createDiv({ cls: 'nav-folder-children' });
    this.contentEl.setChildrenInPlace([rootEl]);
    this.redrawFiles();
  }

  private redrawFiles(): void {
    const openFile = this.app.workspace.getActiveFile();
    const childrenEl = this.childrenEl;
    childrenEl.empty();
    // Add support for the Front Matter Title plugin (https://github.com/snezhig/obsidian-front-matter-title)
    // Get the plugin's safe API and check if the plugin is enabled.
    // If the plugin is not installed, this will not create an error.
    const frontMatterApi = getApiSafe(this.app);
    // We query the "explorer" feature because it is the closest in form to this plugin's features.
    const frontMatterEnabled = frontMatterApi && frontMatterApi.getEnabledFeatures().contains('explorer');
    const frontMatterResolver = frontMatterEnabled
      ? frontMatterApi.getResolverFactory()?.createResolver('explorer')
      : null;

    const filter = this.searchInput.value.toLowerCase();
    const filteredFiles = this.data.recentFiles.filter(
      (file) => file.basename.toLowerCase().includes(filter) || file.path.toLowerCase().includes(filter)
    );

    filteredFiles.forEach((currentFile) => {
      const navFile = childrenEl.createDiv({
        cls: 'tree-item nav-file recent-files-file',
      });
      const navFileTitle = navFile.createDiv({
        cls: 'tree-item-self is-clickable nav-file-title recent-files-title',
      });
      const navFileTitleContent = navFileTitle.createDiv({
        cls: 'tree-item-inner nav-file-title-content',
      });
      const navFileTag = navFileTitle.createDiv({
        cls: 'nav-file-tag'
      });
      const navFileSpacer = navFileTitle.createDiv({
        cls: 'tree-item-spacer'
      });

      // If the Front Matter Title plugin is enabled, get the file's title from the plugin.
      const title = frontMatterResolver
        ? frontMatterResolver.resolve(currentFile.path) ?? currentFile.basename
        : currentFile.basename;

      navFileTitleContent.setText(title);
      const timeEl = navFileTitleContent.createSpan({ cls: 'recent-files-time', text: this.formatTimestamp(currentFile.mtime) });

      const tFile = this.app.vault.getFileByPath(currentFile.path);
      const extension = tFile?.extension
      if (extension && extension !== 'md') {
        navFileTag.setText(extension)
      }

      setTooltip(navFile, currentFile.path);

      if (openFile && currentFile.path === openFile.path) {
        navFileTitle.addClass('is-active');
      }

      navFileTitle.setAttr('draggable', 'true');
      navFileTitle.addEventListener('dragstart', (event: DragEvent) => {
        if (!currentFile?.path) return;

        const file = this.app.metadataCache.getFirstLinkpathDest(
          currentFile.path,
          '',
        );

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const dragManager = (this.app as any).dragManager;
        const dragData = dragManager.dragFile(event, file);
        dragManager.onDragStart(event, dragData);
      });

      navFileTitle.addEventListener('mouseover', (event: MouseEvent) => {
        if (!currentFile?.path) return;

        this.app.workspace.trigger('hover-link', {
          event,
          source: RecentFilesListViewType,
          hoverParent: this.contentEl,
          targetEl: navFile,
          linktext: currentFile.path,
        });
      });

      navFileTitle.addEventListener('contextmenu', (event: MouseEvent) => {
        if (!currentFile?.path) return;
        navFileTitle.addClass('is-active');

        const menu = new Menu();

        const originalHide = menu.hide;
        menu.hide = () => {
          navFileTitle.removeClass('is-active');
          originalHide.call(menu);
          return menu;
        };

        menu.addItem((item) =>
          item
            .setSection('action')
            .setTitle('Open in new tab')
            .setIcon('file-plus')
            .onClick(() => {
              this.focusFile(currentFile, 'tab');
            }),
        );
        const file = this.app.vault.getAbstractFileByPath(currentFile?.path);
        this.app.workspace.trigger(
          'file-menu',
          menu,
          file,
          'link-context-menu',
        );
        menu.showAtPosition({ x: event.clientX, y: event.clientY });
      });

      navFileTitle.addEventListener('click', (event: MouseEvent) => {
        if (!currentFile || event.button !== 0) return;

        const newLeaf = Keymap.isModEvent(event);
        this.focusFile(currentFile, newLeaf);
      });

      navFileTitleContent.addEventListener('mousedown', (event: MouseEvent) => {
        if (!currentFile) return;

        if (event.button === 1) {
          event.preventDefault();
          this.focusFile(currentFile, 'tab');
        }
      });

      const navFileDelete = navFileTitle.createDiv({
        cls: 'recent-files-file-delete menu-item-icon',
      });
      setIcon(navFileDelete, 'lucide-x');
      navFileDelete.addEventListener('click', async (event) => {
        event.stopPropagation();
        await this.removeFile(currentFile);
        this.redrawFiles();
      });
    });
  }

  private formatTimestamp(timestamp: number): string {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const YYYY = date.getFullYear();
    const MM = (date.getMonth() + 1).toString().padStart(2, '0');
    const dd = date.getDate().toString().padStart(2, '0');
    const HH = date.getHours().toString().padStart(2, '0');
    const mm = date.getMinutes().toString().padStart(2, '0');
    return `${MM}-${dd} ${HH}:${mm}`;
  }

  private readonly removeFile = async (file: FilePath): Promise<void> => {
    this.data.recentFiles = this.data.recentFiles.filter(
      (currFile) => currFile.path !== file.path,
    );
    await this.plugin.saveData();
  };

  /**
   * Open the provided file in the most recent leaf.
   *
   * @param shouldSplit Whether the file should be opened in a new split, or in
   * the most recent split. If the most recent split is pinned, this is set to
   * true.
   */
  private readonly focusFile = (file: FilePath, newLeaf: boolean | PaneType): void => {
    const targetFile = this.app.vault
      .getFiles()
      .find((f) => f.path === file.path);

    if (targetFile) {
      const existingLeaf = this.app.workspace.getLeavesOfType('markdown').find(leaf => {
        const viewState = leaf.getViewState();
        return viewState.state && viewState.state.file === targetFile.path;
      });

      if (existingLeaf) {
        this.app.workspace.setActiveLeaf(existingLeaf);
      } else {
        this.app.workspace.getLeaf(true).openFile(targetFile);
      }
    } else {
      new Notice('Cannot find a file with that name');
      this.data.recentFiles = this.data.recentFiles.filter(
        (fp) => fp.path !== file.path,
      );
      this.plugin.saveData();
      this.redraw();
    }
  };
}

export default class RecentFilesPlugin extends Plugin {
  public data: RecentFilesData;
  public view: RecentFilesListView | undefined;

  public async onload(): Promise<void> {
    console.log('Recent Files: Loading plugin v' + this.manifest.version);

    await this.loadData();

    addIcon('sweep', sweepIcon);

    this.registerView(
      RecentFilesListViewType,
      (leaf) => (this.view = new RecentFilesListView(leaf, this, this.data)),
    );

    this.addCommand({
      id: 'recent-files-open',
      name: 'Open',
      callback: async () => {
        let leaf: WorkspaceLeaf | null;
        [leaf] = this.app.workspace.getLeavesOfType(
          RecentFilesListViewType,
        );
        if (!leaf) {
          leaf = this.app.workspace.getLeftLeaf(false);
          await leaf?.setViewState({ type: RecentFilesListViewType });
        }

        if (leaf) {
          this.app.workspace.revealLeaf(leaf);
        }
      },
    });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.app.workspace as any).registerHoverLinkSource(
      RecentFilesListViewType,
      {
        display: 'Recent Files',
        defaultMod: true,
      },
    );

    this.registerEvent(this.app.vault.on('rename', this.handleRename));
    this.registerEvent(this.app.vault.on('delete', this.handleDelete));
    this.registerEvent(this.app.workspace.on('file-open', this.onFileOpen));

    this.addSettingTab(new RecentFilesSettingTab(this.app, this));
  }

  public onunload(): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (this.app.workspace as any).unregisterHoverLinkSource(
      RecentFilesListViewType,
    );
  }

  public async loadData(): Promise<void> {
    this.data = Object.assign(DEFAULT_DATA, await super.loadData());
  }

  public async saveData(): Promise<void> {
    await super.saveData(this.data);
  }

  public async onExternalSettingsChange(): Promise<void> {
    await this.loadData();
    await this.pruneLength();
    await this.pruneOmittedFiles();
    this.view?.redraw();
  }

  public readonly pruneOmittedFiles = async (): Promise<void> => {
    const lengthBefore = this.data.recentFiles.length;
    this.data.recentFiles = this.data.recentFiles.filter(this.shouldAddFile);
    if (lengthBefore !== this.data.recentFiles.length) {
      await this.saveData();
    }
  };

  public readonly pruneLength = async (): Promise<void> => {
    const toRemove =
      this.data.recentFiles.length - (this.data.maxLength || defaultMaxLength);
    if (toRemove > 0) {
      this.data.recentFiles.splice(
        this.data.recentFiles.length - toRemove,
        toRemove,
      );
    }
    await this.saveData();
  };

  public readonly shouldAddFile = (file: FilePath): boolean => {
    // Matches for ignored Paths
    const patterns: string[] = this.data.omittedPaths.filter(
      (path) => path.length > 0,
    );
    const fileMatchesRegex = (pattern: string): boolean => {
      try {
        return new RegExp(pattern).test(file.path);
      } catch (err) {
        console.error('Recent Files: Invalid regex pattern: ' + pattern);
        return false;
      }
    };

    if (patterns.some(fileMatchesRegex)) {
      return false;
    }

    // Matches for ignored Tags
    const tfile = this.app.vault.getFileByPath(file.path);
    if (tfile) {
      const omittedTags: string[] = this.data.omittedTags.filter(
        (tag) => tag.length > 0,
      );

      /*
       Tag(s) may be rendered in one of two ways. If only one tag is
       present, as a string:
       ```yaml
       tags: tag1
       ```

       or, if one or more tags are present, in an array:
       ```yaml
       tags:
        - tag1
        - journal/tag2
       ```

       If there are no tags, the `frontmatter.tags` array is empty.
      */
      const fileTags: string | string[] = this.app.metadataCache.getFileCache(tfile)?.frontmatter?.tags;

      /*
        Calling toString() here will flatten an array, or return the string.
        i.e., ["tag1", "journal/tag2"] will become "tag1,journal/tag2"

        Thus, permitting a normal regex match.

        Though undocumented, passing an array into RegExp.test() works as it is
        coerced it into a string as described.
      */
      const tagMatchesRegex = (pattern: string): boolean => {
        try {
          return new RegExp(pattern).test(fileTags.toString());
        } catch (err) {
          console.error('Recent Files: Invalid regex pattern: ' + pattern);
          return false;
        }
      };

      if (omittedTags.some(tagMatchesRegex)) {
        return false;
      }
    }

    // Matches for Bookmarks
    // @ts-ignore
    const bookmarksPlugin = this.app.internalPlugins.getEnabledPluginById('bookmarks');
    if (tfile && this.data.omitBookmarks && bookmarksPlugin) {
      const bookmarkedFiles: BookmarkedFile[] = bookmarksPlugin.items;
      if (bookmarkedFiles.some(({ path }) => path === tfile.path)) {
        return false;
      }
    }

    return true;
  };

  public onUserEnable(): void {
    // Open our view automatically only when the plugin is first enabled.
    this.app.workspace.ensureSideLeaf(RecentFilesListViewType, 'left', { reveal: true });
  }

  private readonly update = async (openedFile: TFile): Promise<void> => {
    if (!openedFile) {
      return;
    }

    await this.updateData(openedFile);

    // Update the view if there is one.
    const leaf = this.app.workspace.getLeavesOfType(RecentFilesListViewType).first();
    if (leaf && leaf.view instanceof RecentFilesListView) {
      leaf.view.redraw();
    }
  };

  private readonly onFileOpen = async (openedFile: TFile): Promise<void> => {
    if (!openedFile) {
      return;
    }
    if (this.data.updateOn === 'file-edit') {
      this.app.workspace.off('quick-preview', this.waitingForEdit);
      this.registerEvent(this.app.workspace.on('quick-preview', this.waitingForEdit))
    } else {
      this.update(openedFile);
    }
    // Update the view if there is one.
    // We redraw the leaf to handle active file highlighting.
    const leaf = this.app.workspace.getLeavesOfType(RecentFilesListViewType).first();
    if (leaf && leaf.view instanceof RecentFilesListView) {
      leaf.view.redraw();
    }
  }

  private readonly waitingForEdit = async (editedFile: TFile, data: string): Promise<void> => {
    this.update(editedFile);
    this.app.workspace.off('quick-preview', this.waitingForEdit);
  }

  private readonly updateData = async (file: TFile): Promise<void> => {
    const lengthBefore = this.data.recentFiles.length;
    this.data.recentFiles = this.data.recentFiles.filter(
      (currFile) => currFile.path !== file.path,
    );
    let needsSave = lengthBefore !== this.data.recentFiles.length;

    if (this.shouldAddFile({ path: file.path, basename: file.basename, mtime: 0 })) {
      this.data.recentFiles.unshift({
        basename: file.basename,
        path: file.path,
        mtime: Date.now()
      });
      needsSave = true;
    }

    if (needsSave) {
      await this.pruneLength(); // Handles the save
    }
  };

  private readonly handleRename = async (
    file: TAbstractFile,
    oldPath: string,
  ): Promise<void> => {

    const entry = this.data.recentFiles.find(
      (recentFile) => recentFile.path === oldPath,
    );
    if (entry) {
      entry.path = file.path;
      entry.basename = this.trimExtension(file.name);
      this.view?.redraw();
      await this.saveData();
    }
  };

  private readonly handleDelete = async (
    file: TAbstractFile,
  ): Promise<void> => {
    const beforeLen = this.data.recentFiles.length;
    this.data.recentFiles = this.data.recentFiles.filter(
      (recentFile) => recentFile.path !== file.path,
    );

    if (beforeLen !== this.data.recentFiles.length) {
      this.view?.redraw();
      await this.saveData();
    }
  };

  // trimExtension can be used to turn a filename into a basename when
  // interacting with a TAbstractFile that does not have a basename property.
  // private readonly trimExtension = (name: string): string => name.split('.')[0];
  // from: https://stackoverflow.com/a/4250408/617864
  private readonly trimExtension = (name: string): string =>
    name.replace(/\.[^/.]+$/, '');
}

class RecentFilesSettingTab extends PluginSettingTab {
  private readonly plugin: RecentFilesPlugin;

  constructor(app: App, plugin: RecentFilesPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  public display(): void {
    const { containerEl } = this;
    containerEl.empty();

    const patternFragment = document.createDocumentFragment();
    const link = document.createElement('a');
    link.href =
      'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Guide/Regular_Expressions#writing_a_regular_expression_pattern';
    link.text = 'MDN - Regular expressions';
    patternFragment.append('RegExp patterns to ignore. One pattern per line. See ');
    patternFragment.append(link);
    patternFragment.append(' for help.');

    new Setting(containerEl)
      .setName('Omitted pathname patterns')
      .setDesc(patternFragment)
      .addTextArea((textArea) => {
        textArea.inputEl.setAttr('rows', 6);
        textArea
          .setPlaceholder('^daily/\n\\.png$\nfoobar.*baz')
          .setValue(this.plugin.data.omittedPaths.join('\n'));
        textArea.inputEl.onblur = (e: FocusEvent) => {
          const patterns = (e.target as HTMLInputElement).value;
          this.plugin.data.omittedPaths = patterns.split('\n');
          this.plugin.pruneOmittedFiles();
          this.plugin.view?.redraw();
        };
      });


    const tagFragment = document.createDocumentFragment();
    tagFragment.append('Frontmatter-tag patterns to ignore. One pattern' +
      ' per line.');

    new Setting(containerEl)
      .setName('Omitted frontmatter-tag patterns')
      .setDesc(tagFragment)
      .addTextArea((textArea) => {
        textArea.inputEl.setAttr('rows', 6);
        textArea
          .setPlaceholder('ignore\narchive/a/b')
          .setValue(this.plugin.data.omittedTags.join('\n'));
        textArea.inputEl.onblur = (e: FocusEvent) => {
          const patterns = (e.target as HTMLInputElement).value;
          this.plugin.data.omittedTags = patterns.split('\n');
          this.plugin.pruneOmittedFiles();
          this.plugin.view?.redraw();
        };
      });

    new Setting(containerEl)
      .setName('Omit bookmarked files')
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.data.omitBookmarks)
          .onChange((value) => {
            this.plugin.data.omitBookmarks = value;
            this.plugin.pruneOmittedFiles();
            this.plugin.view?.redraw();
          });
      });

      new Setting(containerEl)
      .setName('Update list when file is:')
        .addDropdown((dropdown) => {
          dropdown
            .addOption('file-open', 'Opened')
            .addOption('file-edit', 'Changed')
            .setValue(this.plugin.data.updateOn)
            .onChange((value: 'file-edit' | 'file-open') => {
              this.plugin.data.updateOn = value;
              this.plugin.pruneOmittedFiles();
              this.plugin.view?.redraw();
            });
        });

    new Setting(containerEl)
      .setName('List length')
      .setDesc('Maximum number of filenames to keep in the list.')
      .addText((text) => {
        text.inputEl.setAttr('type', 'number');
        text.inputEl.setAttr('placeholder', defaultMaxLength);
        text
          .setValue(this.plugin.data.maxLength?.toString() || '')
          .onChange((value) => {
            const parsed = parseInt(value, 10);
            if (!Number.isNaN(parsed) && parsed <= 0) {
              new Notice('List length must be a positive integer');
              return;
            }
          });
        text.inputEl.onblur = (e: FocusEvent) => {
          const maxfiles = (e.target as HTMLInputElement).value;
          const parsed = parseInt(maxfiles, 10);
          this.plugin.data.maxLength = parsed;
          this.plugin.pruneLength();
          this.plugin.view?.redraw();
        };
      });

    const div = containerEl.createEl('div', {
      cls: 'recent-files-donation',
    });

    const donateText = document.createElement('p');
    donateText.appendText(
      'If this plugin adds value for you and you would like to help support ' +
      'continued development, please use the buttons below:',
    );
    div.appendChild(donateText);

    const parser = new DOMParser();

    div.appendChild(
      createDonateButton(
        'https://paypal.me/tgrosinger',
        parser.parseFromString(paypal, 'text/xml').documentElement,
      ),
    );

    div.appendChild(
      createDonateButton(
        'https://www.buymeacoffee.com/tgrosinger',
        parser.parseFromString(buyMeACoffee, 'text/xml').documentElement,
      ),
    );
  }
}

const createDonateButton = (link: string, img: HTMLElement): HTMLElement => {
  const a = document.createElement('a');
  a.setAttribute('href', link);
  a.addClass('recent-files-donate-button');
  a.appendChild(img);
  return a;
};

const sweepIcon = '';

const buyMeACoffee = '';

const paypal = '';
