import { LANDSCAPE_CATEGORIES, SPECIAL_PLACE_CATEGORIES } from './landscape-layers.js';
import { PUBLICATION_TYPES } from './publication-data.js';

const icons = {
  cities: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V10h6v11M9 21V3h7v18M16 21V8h5v13M1 21h22M5 13h1m-1 4h1m6-10h1m-1 4h1m-1 4h1m5-3h1m-1 4h1"/></svg>',
  borders: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 5 6-2 6 3 6-2v16l-6 2-6-3-6 2Z"/><path d="M9 3v16M15 6v16" stroke-dasharray="2 3"/></svg>',
  roads: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 22 8 2h8l4 20M12 3v3m0 4v3m0 4v4"/></svg>',
  moonPaths: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3a8 8 0 1 0 4 13A9 9 0 0 1 17 3Z"/><path d="m3 22 4-3 4 2 4-3" stroke-dasharray="2 2"/></svg>',
  landscape: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m2 21 7-14 6 14M12 21l5-9 5 9M17 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4"/></svg>'
};

export function createLayerBar({onCitiesChange, onBordersChange, onRoadsChange, onMoonPathsChange, onLandscapeChange, onSpecialPlacesChange, onPublicationsChange, onFansChange, onPublicationPanel}) {
  const bar = document.createElement('nav');
  bar.className = 'layer-bar';
  bar.setAttribute('aria-label', 'Kartenebenen');
  const status = document.createElement('div');
  status.className = 'layer-status';
  status.setAttribute('role', 'status');
  status.hidden = true;
  function toggle(name, label, initial, onChange, detail = '') {
    let active = initial;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'layer-toggle';
    button.innerHTML = icons[name]; // Only the static icons above, never remote content.
    const caption = document.createElement('span');
    caption.textContent = label;
    button.append(caption);
    function render() {
      button.setAttribute('aria-pressed', String(active));
      button.title = `${label} ${active ? 'ausblenden' : 'einblenden'}${detail ? ' · ' + detail : ''}`;
    }
    async function set(next) {
      if (button.disabled || next === active) return;
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      status.hidden = true;
      try {
        await onChange(next);
        active = next;
      } catch (error) {
        status.textContent = `${label} konnten nicht geladen werden. Zum Wiederholen erneut anklicken.`;
        status.hidden = false;
        console.warn(`${label}:`, error);
      } finally {
        button.disabled = false;
        button.removeAttribute('aria-busy');
        render();
      }
    }
    render();
    button.addEventListener('click', () => void set(!active));
    bar.append(button);
    return set;
  }
  const setCities = toggle('cities', 'Städte', true, onCitiesChange);
  const setBorders = toggle('borders', 'Grenzen', false, onBordersChange);
  const setRoads = onRoadsChange ? toggle('roads', 'Straßen', false, onRoadsChange,
    'Straßen ab Zoom 5.2') : null;
  const setMoonPaths = onMoonPathsChange ? toggle('moonPaths', 'Mondpfade', false, onMoonPathsChange,
    'Mondpfade ab Zoom 2') : null;
  const categoryPanels = [];
  function categoryGroup({onChange, categories, id, label, title, helpText, icon}) {
    let state = Object.fromEntries(categories.map(c => [c.id, false])), busy = false;
    let setSelection;
    const group = document.createElement('div');
    group.className = 'landscape-control';
    const master = document.createElement('button');
    master.type = 'button';
    master.className = `layer-toggle ${id}-master`;
    master.innerHTML = icon;
    const masterCaption = document.createElement('span');
    masterCaption.textContent = label;
    master.append(masterCaption);
    const expand = document.createElement('button');
    expand.type = 'button';
    expand.className = `landscape-expand ${id}-expand`;
    expand.textContent = '▾';
    expand.setAttribute('aria-label', `${label}: Ebenen auswählen`);
    expand.setAttribute('aria-expanded', 'false');
    expand.setAttribute('aria-controls', `${id}-panel`);
    const panel = document.createElement('section');
    panel.className = 'landscape-panel';
    panel.id = `${id}-panel`;
    panel.hidden = true;
    panel.setAttribute('aria-label', label);
    const heading = document.createElement('strong');
    heading.textContent = title;
    const help = document.createElement('p');
    help.textContent = helpText;
    panel.append(heading, help);
    const grid = document.createElement('div');
    grid.className = 'landscape-options';
    const buttons = new Map();
    for (const c of categories) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `layer-toggle landscape-option ${id}-option`;
      button.style.setProperty('--layer-color', c.color);
      button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${c.path}"/></svg>`;
      const caption = document.createElement('span');
      caption.textContent = c.label;
      button.append(caption);
      button.addEventListener('click', () => void setSelection({...state, [c.id]: !state[c.id]}));
      buttons.set(c.id, button);
      grid.append(button);
    }
    panel.append(grid);
    function render() {
      const count = Object.values(state).filter(Boolean).length;
      master.setAttribute('aria-pressed', count === 0 ? 'false' : count === categories.length ? 'true' : 'mixed');
      master.title = `${label}: alle ${count === categories.length ? 'ausblenden' : 'einblenden'}`;
      master.disabled = busy;
      for (const c of categories) {
        const button = buttons.get(c.id);
        button.setAttribute('aria-pressed', String(state[c.id]));
        button.title = `${c.label} ${state[c.id] ? 'ausblenden' : 'einblenden'}`;
        button.disabled = busy;
      }
    }
    setSelection = async next => {
      if (busy) return;
      busy = true;
      render();
      master.setAttribute('aria-busy', 'true');
      status.hidden = true;
      const updated = Object.fromEntries(categories.map(c => [c.id, !!next[c.id]]));
      try {
        await onChange(updated);
        state = updated;
      } catch (error) {
        status.textContent = `${label}: Daten konnten nicht geladen werden. Bitte erneut versuchen.`;
        status.hidden = false;
        console.warn(label, error);
      } finally {
        busy = false;
        master.removeAttribute('aria-busy');
        render();
      }
    };
    master.addEventListener('click', () => {
      const all = !Object.values(state).every(Boolean);
      void setSelection(Object.fromEntries(categories.map(c => [c.id, all])));
    });
    function showPanel(show) {
      if (show) for (const other of categoryPanels) if (other.id !== id) other.close();
      panel.hidden = !show;
      expand.setAttribute('aria-expanded', String(show));
    }
    categoryPanels.push({id, close: () => showPanel(false)});
    expand.addEventListener('click', () => showPanel(panel.hidden));
    document.addEventListener('click', event => { if (!bar.contains(event.target)) showPanel(false); });
    bar.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !panel.hidden) {
        event.stopPropagation();
        showPanel(false);
        expand.focus();
      }
    });
    render();
    group.append(master, expand);
    bar.append(group, panel);
    if (id === 'publications') onPublicationPanel?.(panel);
    return setSelection;
  }
  const setLandscape = onLandscapeChange ? categoryGroup({onChange: onLandscapeChange,
    categories: LANDSCAPE_CATEGORIES, id: 'landscape', label: 'Landschaft', title: 'Landschaftsmerkmale',
    helpText: 'Einzeln wählen oder alle über Landschaft schalten. Mehr Details beim Hineinzoomen.', icon: icons.landscape}) : null;
  const setSpecialPlaces = onSpecialPlacesChange ? categoryGroup({onChange: onSpecialPlacesChange,
    categories: SPECIAL_PLACE_CATEGORIES, id: 'special-places', label: 'Besondere Orte', title: 'Besondere Orte',
    helpText: 'Einzeln wählen oder alle gemeinsam schalten. Weiße Flecken werden dezent hervorgehoben.',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3 7 7 1-5 5 1 7-6-4-6 4 1-7-5-5 7-1Z"/></svg>'}) : null;
  const bookIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7l2 2 2-2h7v17h-7l-2 2-2-2H3ZM12 5v17"/></svg>';
  const setPublications = onPublicationsChange ? categoryGroup({onChange: onPublicationsChange,
    categories: PUBLICATION_TYPES, id: 'publications', label: 'Publikationen', title: 'Publikationen nach Basistyp',
    helpText: 'Mehrere Typen kombinieren. Jede Publikation erscheint an allen zugeordneten Handlungsorten. Flächen werden durch einen Kartenpunkt vertreten.', icon: bookIcon}) : null;
  icons.fans = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3 12a5 5 0 0 1 9-7 5 5 0 0 1 9 7Z"/></svg>';
  const setFans = onFansChange ? toggle('fans', 'Fanmaterial', false, onFansChange,
    'Nicht offizielle Publikationen zusätzlich anzeigen') : null;
  // Keep toolbar actions separate from any map click handlers.
  bar.addEventListener('click', event => event.stopPropagation());
  bar.append(status);
  document.body.append(bar);
  return {setCities, setBorders, setRoads, setMoonPaths, setLandscape, setSpecialPlaces, setPublications, setFans};
}
