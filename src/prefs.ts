import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import GLib from 'gi://GLib';
import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const THEMES = {
  dark: { bg: 'rgba(0, 0, 0, 0.8)', border: 'rgba(255, 255, 255, 0.2)', text: 'rgba(255, 255, 255, 0.9)', header: 'rgba(255, 255, 255, 0.9)' },
  light: { bg: 'rgba(255, 255, 255, 0.8)', border: 'rgba(0, 0, 0, 0.2)', text: 'rgba(0, 0, 0, 0.9)', header: 'rgba(0, 0, 0, 0.9)' },
  dracula: { bg: 'rgba(40, 42, 54, 0.9)', border: 'rgba(98, 114, 164, 0.5)', text: 'rgba(248, 248, 242, 1)', header: 'rgba(189, 147, 249, 1)' },
  nord: { bg: 'rgba(46, 52, 64, 0.9)', border: 'rgba(76, 86, 106, 0.5)', text: 'rgba(236, 239, 244, 1)', header: 'rgba(136, 192, 208, 1)' },
  gruvbox: { bg: 'rgba(40, 40, 40, 0.9)', border: 'rgba(168, 153, 132, 0.5)', text: 'rgba(235, 219, 178, 1)', header: 'rgba(250, 189, 47, 1)' }
};

const AVAILABLE_ICONS = [
  { id: 'view-list-symbolic', label: 'List (Default for All Tasks)' },
  { id: 'folder-download-symbolic', label: 'Inbox Tray (Default for Inbox)' },
  { id: 'starred-symbolic', label: 'Star / Priority' },
  { id: 'applications-engineering-symbolic', label: 'Engineering / Tools' },
  { id: 'user-home-symbolic', label: 'Home' },
  { id: 'preferences-system-symbolic', label: 'Tech / System / Code' },
  { id: 'user-bookmarks-symbolic', label: 'Bookmark / Ribbon / Personal' },
  { id: 'folder-documents-symbolic', label: 'Documents / Study' },
  { id: 'document-edit-symbolic', label: 'Edit / Notes' },
  { id: 'package-x-generic-symbolic', label: 'Package / Shopping' },
  { id: 'folder-music-symbolic', label: 'Music' },
  { id: 'folder-pictures-symbolic', label: 'Pictures / Photos' },
  { id: 'folder-videos-symbolic', label: 'Videos' },
  { id: 'chat-message-new-symbolic', label: 'Chat / Messages' },
  { id: 'x-office-spreadsheet-symbolic', label: 'Calculator / Finance' },
  { id: 'x-office-calendar-symbolic', label: 'Calendar / Time' },
  { id: 'alarm-symbolic', label: 'Alarm / Bell' },
  { id: 'weather-clear-symbolic', label: 'Sun / Weather / Health' },
  { id: 'find-location-symbolic', label: 'Location Pin / Travel' },
  { id: 'x-office-drawing-symbolic', label: 'Drawing / Design' },
  { id: 'x-office-presentation-symbolic', label: 'Presentation' },
  { id: 'x-office-address-book-symbolic', label: 'Contacts' },
  { id: 'web-browser-symbolic', label: 'Web / Internet' },
  { id: 'task-due-symbolic', label: 'Task Checkmark' },
  { id: 'folder-symbolic', label: 'Generic Folder' },
];

function getSmartKeywordIcon(projectName: string): string {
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

export default class TodoWidgetPreferences extends ExtensionPreferences {
  private _settings!: Gio.Settings;

  async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
    this._settings = this.getSettings();
    window.set_default_size(600, 680);

    window.connect('close-request', () => {
      this._settings = null as any;
    });

    this._buildGeneralPage(window);
    this._buildAppearancePage(window);
    this._buildProjectsPage(window);
  }

  private _buildGeneralPage(window: Adw.PreferencesWindow): void {
    const page = new Adw.PreferencesPage({
      title: 'General',
      icon_name: 'preferences-system-symbolic',
    });
    window.add(page);

    // Group: Widget
    const widgetGroup = new Adw.PreferencesGroup({
      title: 'Widget',
    });
    page.add(widgetGroup);

    widgetGroup.add(
      this._createSwitchRow(
        'always-on-top',
        'Always on Top',
        'Keep widget above windows (recommended on Ubuntu/Wayland)',
        'view-pin-symbolic',
      ),
    );
    widgetGroup.add(
      this._createSwitchRow(
        'lock-position',
        'Lock Position',
        'Disable drag-and-drop repositioning on the desktop',
        'changes-prevent-symbolic',
      ),
    );
    widgetGroup.add(
      this._createShortcutRow(
        window,
        'shortcut-add-task',
        'Quick Add Shortcut',
        'Global shortcut to open and focus the add task input',
        'input-keyboard-symbolic',
      ),
    );
    widgetGroup.add(
      this._createSubpageRow(
        window,
        'Position and Size',
        'Width limit and exact screen coordinates',
        'preferences-desktop-display-symbolic',
        (subPage) => {
          const sizeGroup = new Adw.PreferencesGroup({ title: 'Dimensions' });
          sizeGroup.add(
            this._createSpinRow(
              'widget-max-width',
              'Maximum Width',
              'Max widget width in pixels before wrapping long lines',
              280,
              1000,
              10,
              'view-fullscreen-symbolic',
            ),
          );
          subPage.add(sizeGroup);

          const posGroup = new Adw.PreferencesGroup({
            title: 'Screen Coordinates',
            description: 'Percentage of primary monitor width and height.',
          });
          posGroup.add(
            this._createSpinRow('position-x', 'X Position (%)', 'Horizontal position', 0, 100, 1),
          );
          posGroup.add(
            this._createSpinRow('position-y', 'Y Position (%)', 'Vertical position', 0, 100, 1),
          );
          subPage.add(posGroup);
        },
      ),
    );

    // Group: Tasks and File
    const tasksGroup = new Adw.PreferencesGroup({
      title: 'Tasks and File',
    });
    page.add(tasksGroup);

    tasksGroup.add(
      this._createFilePathRow(window, 'todo-file-path', 'Todo File Path', 'document-open-symbolic'),
    );
    tasksGroup.add(
      this._createSwitchRow(
        'show-completed',
        'Show Completed Tasks',
        'Display checked-off tasks in the list',
        'object-select-symbolic',
      ),
    );

    const behaviorKeys = ['cross', 'delete'];
    const completedBehaviorRow = new Adw.ComboRow({
      title: 'Completed Task Action',
      subtitle: 'What happens when a task is checked off',
      model: Gtk.StringList.new(['Cross out task (todo.txt style)', 'Delete task immediately']),
    });
    this._addLeadingIcon(completedBehaviorRow, 'edit-clear-symbolic');
    const behaviorIndex = behaviorKeys.indexOf(this._settings.get_string('completed-behavior'));
    if (behaviorIndex !== -1) {
      completedBehaviorRow.selected = behaviorIndex;
    }
    completedBehaviorRow.connect('notify::selected', () => {
      this._settings.set_string('completed-behavior', behaviorKeys[completedBehaviorRow.selected]);
    });
    tasksGroup.add(completedBehaviorRow);

    tasksGroup.add(
      this._createSpinRow(
        'update-interval',
        'Sync Interval (ms)',
        'Fallback polling interval in milliseconds (0 to disable)',
        0,
        3600000,
        1000,
        'view-refresh-symbolic',
      ),
    );
  }

  private _buildAppearancePage(window: Adw.PreferencesWindow): void {
    const page = new Adw.PreferencesPage({
      title: 'Appearance',
      icon_name: 'applications-graphics-symbolic',
    });
    window.add(page);

    // Group: Theme
    const themeGroup = new Adw.PreferencesGroup({
      title: 'Theme',
    });
    page.add(themeGroup);

    const themeKeys = ['system', 'dark', 'light', 'dracula', 'nord', 'gruvbox', 'custom'];
    const themeRow = new Adw.ComboRow({
      title: 'Theme Preset',
      subtitle: 'Select a preset palette or customize colors',
      model: Gtk.StringList.new(['System', 'Dark', 'Light', 'Dracula', 'Nord', 'Gruvbox', 'Custom']),
    });
    this._addLeadingIcon(themeRow, 'preferences-color-symbolic');

    const currentIndex = themeKeys.indexOf(this._settings.get_string('theme'));
    if (currentIndex !== -1) {
      themeRow.selected = currentIndex;
    }

    themeRow.connect('notify::selected', () => {
      const selectedTheme = themeKeys[themeRow.selected];
      this._settings.set_string('theme', selectedTheme);

      if (selectedTheme !== 'custom' && selectedTheme !== 'system') {
        const themeColors = THEMES[selectedTheme as keyof typeof THEMES];
        if (themeColors) {
          this._settings.set_string('background-color', themeColors.bg);
          this._settings.set_string('border-color', themeColors.border);
          this._settings.set_string('text-color', themeColors.text);
          this._settings.set_string('header-color', themeColors.header);
        }
      }
    });
    themeGroup.add(themeRow);

    themeGroup.add(
      this._createSubpageRow(
        window,
        'Custom Colors',
        'Background, border, text, and header RGBA colors',
        'color-select-symbolic',
        (subPage) => {
          const colorsGroup = new Adw.PreferencesGroup({
            title: 'Custom Palette',
            description: 'Editing any color automatically switches the theme preset to Custom.',
          });
          const syncThemeDropdown = () => {
            themeRow.selected = themeKeys.indexOf('custom');
          };
          colorsGroup.add(
            this._createColorRow('background-color', 'Background Color (RGBA)', syncThemeDropdown),
          );
          colorsGroup.add(
            this._createColorRow('border-color', 'Border Color (RGBA)', syncThemeDropdown),
          );
          colorsGroup.add(
            this._createColorRow('text-color', 'Text Color (RGBA)', syncThemeDropdown),
          );
          colorsGroup.add(
            this._createColorRow('header-color', 'Header Color (RGBA)', syncThemeDropdown),
          );
          subPage.add(colorsGroup);
        },
      ),
    );

    // Group: Layout and Style
    const styleGroup = new Adw.PreferencesGroup({
      title: 'Layout and Style',
    });
    page.add(styleGroup);

    styleGroup.add(
      this._createSpinRow(
        'label-font-size',
        'Font Size',
        'Task text size in pixels',
        8,
        48,
        1,
        'font-x-generic-symbolic',
      ),
    );
    styleGroup.add(
      this._createSwitchRow(
        'wrap-tasks',
        'Wrap Long Tasks',
        'Wrap long lines onto multiple rows instead of truncating',
        'format-justify-left-symbolic',
      ),
    );
    styleGroup.add(
      this._createSwitchRow(
        'show-badges',
        'Priority and Due Badges',
        'Turn (A)-(Z) priorities and due:... dates into colored pills',
        'starred-symbolic',
      ),
    );
    styleGroup.add(
      this._createSwitchRow(
        'enable-animations',
        'Smooth Animations',
        'Animate task completion, tooltips, and add-task drawer',
        'media-playback-start-symbolic',
      ),
    );
    styleGroup.add(
      this._createSubpageRow(
        window,
        'Padding and Corners',
        'Border radius and horizontal/vertical spacing',
        'view-grid-symbolic',
        (subPage) => {
          const spacingGroup = new Adw.PreferencesGroup({ title: 'Shape and Spacing' });
          spacingGroup.add(
            this._createSpinRow(
              'border-radius',
              'Border Radius',
              'Corner radius in pixels',
              0,
              50,
              1,
            ),
          );
          spacingGroup.add(
            this._createSpinRow(
              'padding-horizontal',
              'Horizontal Padding',
              'Left and right padding in pixels',
              0,
              100,
              1,
            ),
          );
          spacingGroup.add(
            this._createSpinRow(
              'padding-vertical',
              'Vertical Padding',
              'Top and bottom padding in pixels',
              0,
              100,
              1,
            ),
          );
          subPage.add(spacingGroup);
        },
      ),
    );
  }

  private _buildProjectsPage(window: Adw.PreferencesWindow): void {
    const page = new Adw.PreferencesPage({
      title: 'Projects',
      icon_name: 'folder-symbolic',
    });
    window.add(page);

    // Group: Sidebar
    const sidebarGroup = new Adw.PreferencesGroup({
      title: 'Sidebar',
    });
    page.add(sidebarGroup);

    const projectModeKeys = ['icon', 'both', 'text', 'off'];
    const projectModeRow = new Adw.ComboRow({
      title: 'Sidebar Mode',
      subtitle: 'Display style for grouping tasks by #project tags',
      model: Gtk.StringList.new([
        'Icons Only (Compact)',
        'Icons and Text',
        'Text Only',
        'Disabled (Off)',
      ]),
    });
    this._addLeadingIcon(projectModeRow, 'view-list-symbolic');
    const modeIndex = projectModeKeys.indexOf(this._settings.get_string('projects-mode'));
    if (modeIndex !== -1) {
      projectModeRow.selected = modeIndex;
    }
    projectModeRow.connect('notify::selected', () => {
      this._settings.set_string('projects-mode', projectModeKeys[projectModeRow.selected]);
    });
    sidebarGroup.add(projectModeRow);

    // Group: Project Icons
    const projectIconsGroup = new Adw.PreferencesGroup({
      title: 'Project Icons',
      description: 'Customize icons for projects found in your todo file.',
    });
    page.add(projectIconsGroup);

    let filePath = this._settings.get_string('todo-file-path') || '~/todo.txt';
    if (filePath.startsWith('~')) {
      filePath = GLib.get_home_dir() + filePath.slice(1);
    }

    const projectsList: string[] = ['All Tasks', 'Inbox'];
    try {
      const file = Gio.File.new_for_path(filePath);
      const [success, contents] = file.load_contents(null);
      if (success) {
        const text = new TextDecoder('utf-8')
          .decode(contents)
          .replace(/\{[\s\S]*?\}/g, ' ');
        const mainLines = text
          .split(/\r?\n/)
          .filter((line) => !/^[\t ]/.test(line))
          .join('\n');
        const matches = mainLines.match(/(?:^|\s)(?<![\\/])[#+]([A-Za-z0-9_\-]+)/g);
        if (matches) {
          matches.forEach((m) => {
            const p = m.trim().replace(/^[#+]/, '');
            if (p && !projectsList.includes(p)) {
              projectsList.push(p);
            }
          });
        }
      }
    } catch (e) {
      // Ignore file read error in prefs
    }

    let customIcons: Record<string, string> = {};
    try {
      customIcons = JSON.parse(this._settings.get_string('custom-project-icons') || '{}');
    } catch (e) {
      customIcons = {};
    }

    const iconLabels = AVAILABLE_ICONS.map((i) => i.label);
    const iconIds = AVAILABLE_ICONS.map((i) => i.id);

    const customMappingRow = new Adw.EntryRow({
      title: 'Manual Icon Mappings (JSON)',
      text: this._settings.get_string('custom-project-icons') || '{}',
    });

    projectsList.forEach((proj) => {
      const currentIcon = customIcons[proj] || getSmartKeywordIcon(proj);
      let selectedIndex = iconIds.indexOf(currentIcon);
      if (selectedIndex === -1) {
        selectedIndex = 0;
      }

      const row = new Adw.ComboRow({
        title: proj,
        model: Gtk.StringList.new(iconLabels),
        selected: selectedIndex,
      });
      const previewIcon = new Gtk.Image({ icon_name: iconIds[selectedIndex] });
      row.add_prefix(previewIcon);

      row.connect('notify::selected', () => {
        const chosenIcon = iconIds[row.selected];
        previewIcon.icon_name = chosenIcon;
        customIcons[proj] = chosenIcon;
        const json = JSON.stringify(customIcons);
        this._settings.set_string('custom-project-icons', json);
        customMappingRow.text = json;
      });

      projectIconsGroup.add(row);
    });

    // Group: Advanced
    const advancedGroup = new Adw.PreferencesGroup({
      title: 'Advanced',
    });
    page.add(advancedGroup);

    const expander = new Adw.ExpanderRow({
      title: 'Custom Icon JSON',
      subtitle: 'Edit raw project-to-icon name overrides directly',
    });
    this._addLeadingIcon(expander, 'text-x-generic-symbolic');

    customMappingRow.connect('changed', () => {
      try {
        JSON.parse(customMappingRow.text);
        this._settings.set_string('custom-project-icons', customMappingRow.text);
      } catch (e) {
        // Invalid JSON, don't write
      }
    });
    expander.add_row(customMappingRow);
    advancedGroup.add(expander);
  }

  private _addLeadingIcon(row: Adw.PreferencesRow, iconName?: string): void {
    if (!iconName) return;
    const icon = new Gtk.Image({ icon_name: iconName });
    if (typeof (row as any).add_prefix === 'function') {
      (row as any).add_prefix(icon);
    }
  }

  private _createSubpageRow(
    window: Adw.PreferencesWindow,
    title: string,
    subtitle: string,
    iconName: string,
    buildContent: (subPage: Adw.PreferencesPage) => void,
  ): Adw.ActionRow {
    const row = new Adw.ActionRow({
      title,
      subtitle,
      activatable: true,
    });
    this._addLeadingIcon(row, iconName);
    row.add_suffix(new Gtk.Image({ icon_name: 'go-next-symbolic' }));

    row.connect('activated', () => {
      const subPage = new Adw.PreferencesPage();
      buildContent(subPage);

      const toolbarView = new Adw.ToolbarView();
      toolbarView.add_top_bar(new Adw.HeaderBar());
      toolbarView.set_content(subPage);

      const navPage = new Adw.NavigationPage({
        title,
        child: toolbarView,
      });
      window.push_subpage(navPage);
    });

    return row;
  }

  private _createSwitchRow(
    key: string,
    title: string,
    subtitle: string,
    iconName?: string,
  ): Adw.SwitchRow {
    const row = new Adw.SwitchRow({
      title,
      subtitle,
      active: this._settings.get_boolean(key),
    });
    this._addLeadingIcon(row, iconName);
    row.connect('notify::active', () => {
      this._settings.set_boolean(key, row.active);
    });
    return row;
  }

  private _createShortcutRow(
    window: Adw.PreferencesWindow,
    key: string,
    title: string,
    subtitle: string,
    iconName?: string,
  ): Adw.ActionRow {
    const row = new Adw.ActionRow({
      title,
      subtitle,
      activatable: true,
    });
    this._addLeadingIcon(row, iconName);

    const currentAccels = this._settings.get_strv(key);
    const shortcutLabel = new Gtk.ShortcutLabel({
      accelerator: currentAccels.length > 0 ? currentAccels[0] : '',
      disabled_text: 'Disabled',
      valign: Gtk.Align.CENTER,
    });
    row.add_suffix(shortcutLabel);

    const clearButton = new Gtk.Button({
      icon_name: 'edit-clear-symbolic',
      tooltip_text: 'Disable Shortcut',
      valign: Gtk.Align.CENTER,
      css_classes: ['flat'],
      visible: currentAccels.length > 0,
    });
    clearButton.connect('clicked', () => {
      this._settings.set_strv(key, []);
      shortcutLabel.accelerator = '';
      clearButton.visible = false;
    });
    row.add_suffix(clearButton);

    row.connect('activated', () => {
      const dialog = new Adw.Window({
        title: 'Set Shortcut',
        transient_for: window,
        modal: true,
        default_width: 360,
        default_height: 180,
        resizable: false,
      });

      const box = new Gtk.Box({
        orientation: Gtk.Orientation.VERTICAL,
        spacing: 12,
        margin_top: 24,
        margin_bottom: 24,
        margin_start: 24,
        margin_end: 24,
        valign: Gtk.Align.CENTER,
      });

      const promptLabel = new Gtk.Label({
        label: 'Press a new shortcut combination…',
        css_classes: ['title-3'],
      });
      const hintLabel = new Gtk.Label({
        label: 'Press Backspace to clear or Escape to cancel',
        css_classes: ['dim-label'],
      });

      box.append(promptLabel);
      box.append(hintLabel);
      dialog.set_content(box);

      const keyController = new Gtk.EventControllerKey();
      keyController.connect('key-pressed', (_ctrl, keyval, _keycode, state) => {
        const mask = state & Gtk.accelerator_get_default_mod_mask();

        if (keyval === Gdk.KEY_Escape && mask === 0) {
          dialog.close();
          return true;
        }

        if (keyval === Gdk.KEY_BackSpace && mask === 0) {
          this._settings.set_strv(key, []);
          shortcutLabel.accelerator = '';
          clearButton.visible = false;
          dialog.close();
          return true;
        }

        if (!Gtk.accelerator_valid(keyval, mask)) {
          return true;
        }

        const accel = Gtk.accelerator_name(keyval, mask);
        if (accel) {
          this._settings.set_strv(key, [accel]);
          shortcutLabel.accelerator = accel;
          clearButton.visible = true;
          dialog.close();
        }
        return true;
      });

      dialog.add_controller(keyController);
      dialog.present();
    });

    return row;
  }

  private _createColorRow(key: string, title: string, onChanged?: () => void): Adw.EntryRow {
    const row = new Adw.EntryRow({
      title,
      text: this._settings.get_string(key),
    });

    row.connect('changed', () => {
      this._settings.set_string(key, row.text);
      this._settings.set_string('theme', 'custom');
      onChanged?.();
    });

    return row;
  }

  private _createSpinRow(
    key: string,
    title: string,
    subtitle: string,
    min: number,
    max: number,
    step: number,
    iconName?: string,
  ): Adw.SpinRow {
    let currentValue = 0;
    const variantType = this._settings.get_value(key).get_type_string();
    if (variantType === 'd') {
      currentValue = this._settings.get_double(key);
    } else {
      currentValue = this._settings.get_int(key);
    }

    const row = new Adw.SpinRow({
      title,
      subtitle,
      numeric: true,
      adjustment: new Gtk.Adjustment({
        lower: min,
        upper: max,
        step_increment: step,
        value: currentValue,
      }),
    });
    this._addLeadingIcon(row, iconName);

    row.connect('notify::value', () => {
      if (variantType === 'd') {
        this._settings.set_double(key, row.value);
      } else {
        this._settings.set_int(key, Math.round(row.value));
      }
    });

    return row;
  }

  private _createFilePathRow(
    window: Adw.PreferencesWindow,
    key: string,
    title: string,
    iconName?: string,
  ): Adw.EntryRow {
    const row = new Adw.EntryRow({
      title,
      text: this._settings.get_string(key),
    });
    this._addLeadingIcon(row, iconName);

    row.connect('apply', () => {
      this._settings.set_string(key, row.text);
    });

    const focusController = new Gtk.EventControllerFocus();
    focusController.connect('leave', () => {
      this._settings.set_string(key, row.text);
    });
    row.add_controller(focusController);

    const fileButton = new Gtk.Button({
      icon_name: 'folder-open-symbolic',
      tooltip_text: 'Choose Todo File',
      valign: Gtk.Align.CENTER,
    });

    fileButton.connect('clicked', () => {
      const native = new Gtk.FileChooserNative({
        title: 'Select Todo File',
        transient_for: window,
        action: Gtk.FileChooserAction.OPEN,
        accept_label: '_Open',
        cancel_label: '_Cancel',
      });

      const filter = new Gtk.FileFilter();
      filter.set_name('Text files (*.txt)');
      filter.add_pattern('*.txt');
      native.add_filter(filter);

      const allFilter = new Gtk.FileFilter();
      allFilter.set_name('All files');
      allFilter.add_pattern('*');
      native.add_filter(allFilter);

      native.connect('response', (dialog, response_id) => {
        if (response_id === Gtk.ResponseType.ACCEPT) {
          const file = dialog.get_file();
          if (file) {
            let path = file.get_path();
            if (path) {
              const homeDir = GLib.get_home_dir();
              if (path.startsWith(homeDir)) {
                path = '~' + path.slice(homeDir.length);
              }
              row.text = path;
              this._settings.set_string(key, path);
            }
          }
        }
        dialog.destroy();
      });

      native.show();
    });

    row.add_suffix(fileButton);

    return row;
  }
}
