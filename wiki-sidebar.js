import {publicationLabel} from './publication-data.js';

// Live Semantic MediaWiki data; no server or API key required.
const API = 'https://splitterwiki.de/mediawiki/api.php';
const properties = ['Kurzbeschreibung', 'Steckbrief', 'Profilbild', 'Vorschaubild',
  'Rubrik', 'Hauptkategorie', 'Basistyp', 'Handlungsorte', 'Kanon', 'Heldengrad', 'Enthalten in', 'GehörtZu', 'AngrenzendZu', 'Bevölkerungsanzahl',
  'Bevölkerung', 'Oberhaupt', 'Herrschaftsform', 'Verkehr', 'Geburtsjahr', 'Hauptkarte'];
const cache = new Map();
const wikiUrl = title => `https://splitterwiki.de/wiki/${encodeURIComponent(title.replaceAll(' ', '_'))}`;
// Titles are inserted into SMW query syntax, not only into URL parameters.
const validTitle = title => typeof title === 'string' && title.trim() && !/[\[\]|{}<>#\n\r]/.test(title);
const value = item => typeof item === 'object' ? item.fulltext || '' : String(item ?? '');
function plain(text) {
  const doc = new DOMParser().parseFromString(String(text), 'text/html');
  return doc.body.textContent.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/'{2,5}/g, '').trim();
}
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function external(title, label = title) {
  const link = el('a', '', label);
  link.href = wikiUrl(title);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}
async function request(params, signal) {
  const response = await fetch(`${API}?${new URLSearchParams({format: 'json', origin: '*', ...params})}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(18000)])
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (data.error) throw new Error(data.error.info || data.error.code);
  return data;
}
async function ask(query, signal) {
  const data = await request({action: 'ask', query}, signal);
  if (!data.query?.results) throw new Error('Ungültige Wiki-Antwort');
  return data.query;
}

export function createWikiSidebar(map) {
  const panel = el('aside', 'wiki-sidebar');
  panel.hidden = true;
  panel.setAttribute('aria-label', 'Informationen aus dem Splitterwiki');
  const toolbar = el('div', 'wiki-toolbar');
  const back = el('button', 'wiki-back', '← Zurück');
  back.type = 'button';
  const brand = el('span', 'wiki-brand', 'SPLITTERWIKI');
  const close = el('button', 'wiki-close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Informationen schließen');
  toolbar.append(back, brand, close);
  const content = el('div', 'wiki-content');
  const status = el('div', 'wiki-announcement');
  status.setAttribute('role', 'status');
  panel.append(toolbar, content, status);
  document.body.append(panel);
  let controller, history = [], selectedMarker, originMarker;
  const resize = new ResizeObserver(() => map.resize());
  resize.observe(document.getElementById('map'));

  function drill(title, label = title) {
    const button = el('button', 'wiki-drill', plain(label));
    button.type = 'button';
    button.addEventListener('click', () => open(title));
    return button;
  }
  function notice(text, retry) {
    const box = el('div', 'wiki-notice', text);
    if (retry) {
      const button = el('button', 'wiki-retry', 'Erneut versuchen');
      button.type = 'button';
      button.addEventListener('click', retry);
      box.append(button);
    }
    return box;
  }
  function closePanel() {
    controller?.abort();
    panel.hidden = true;
    document.body.classList.remove('wiki-open');
    selectedMarker?.classList.remove('is-selected');
    originMarker?.focus({preventScroll: true});
    history = [];
  }
  close.addEventListener('click', closePanel);
  back.addEventListener('click', () => {
    history.pop();
    open(history.pop());
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) closePanel();
  });

  async function imageFor(filename, host, signal) {
    try {
      const title = /^(Datei|File):/i.test(filename) ? filename : `Datei:${filename}`;
      const data = await request({action: 'query', titles: title, prop: 'imageinfo',
        iiprop: 'url|extmetadata', iiurlwidth: '900'}, signal);
      if (signal.aborted) return;
      const info = Object.values(data.query?.pages || {})[0]?.imageinfo?.[0];
      if (!info || !/^https:\/\//.test(info.thumburl || info.url)) return;
      const figure = el('figure', 'wiki-figure');
      const link = external(title);
      const image = el('img', 'wiki-hero');
      image.alt = plain(filename.replace(/\.[^.]+$/, ''));
      image.src = info.thumburl || info.url;
      image.addEventListener('error', () => figure.remove());
      link.append(image);
      const caption = el('figcaption');
      const meta = info.extmetadata || {};
      const credits = [meta.Artist?.value, meta.LicenseShortName?.value].filter(Boolean).map(plain).join(' · ');
      caption.append(external(title, credits || 'Bild & Nutzungsrechte im Splitterwiki ↗'));
      figure.append(link, caption);
      host.append(figure);
    } catch (error) {
      if (!signal.aborted) console.warn('Wiki-Bild nicht verfügbar:', error);
    }
  }

  async function related(title, host, signal) {
    let offset = 0;
    const groups = new Map();
    const heading = el('h2', '', 'Mehr entdecken');
    host.append(heading);
    const message = notice('Verknüpfte Artikel werden geladen …');
    host.append(message);
    async function load() {
      message.replaceChildren(el('span', '', 'Verknüpfte Artikel werden geladen …'));
      try {
        const query = await ask(`[[GehörtZu::${title}]]|?Kurzbeschreibung|?Hauptkategorie|?Rubrik|limit=100|offset=${offset}`, signal);
        if (signal.aborted) return;
        const rows = Object.values(query.results);
        for (const row of rows) {
          const p = row.printouts;
          const group = value(p.Hauptkategorie?.[0]) || 'Weitere Artikel';
          if (!groups.has(group)) {
            const details = el('details', 'wiki-group');
            const summary = el('summary');
            const list = el('div', 'wiki-related-list');
            details.append(summary, list);
            host.insertBefore(details, message);
            groups.set(group, {summary, list, count: 0});
          }
          const target = groups.get(group);
          const button = drill(row.fulltext);
          const subtitle = plain(p.Kurzbeschreibung?.[0] || '');
          if (subtitle) button.append(el('small', '', subtitle));
          target.list.append(button);
          target.summary.textContent = `${group} (${++target.count})`;
        }
        offset += rows.length;
        message.replaceChildren();
        if (rows.length === 100) {
          const more = el('button', 'wiki-retry', 'Weitere Artikel laden');
          more.addEventListener('click', load);
          message.append(more);
        } else if (!offset) message.textContent = 'Keine zugehörigen Artikel verzeichnet.';
      } catch (error) {
        if (!signal.aborted) message.replaceChildren(notice('Verknüpfte Artikel konnten nicht geladen werden.', load));
      }
    }
    await load();
  }

  async function open(title, marker = null) {
    if (title && typeof title === 'object' && title.publications) {
      openPublications(title.names, title.publications, marker);
      return;
    }
    if (!validTitle(title)) return;
    title = title.trim();
    controller?.abort();
    controller = new AbortController();
    const {signal} = controller;
    if (marker) {
      selectedMarker?.classList.remove('is-selected');
      selectedMarker = originMarker = marker;
      marker.classList.add('is-selected');
      history = [];
    }
    if (history.at(-1) !== title) history.push(title);
    back.hidden = history.length < 2;
    panel.hidden = false;
    document.body.classList.add('wiki-open');
    content.replaceChildren();
    const hero = el('div', 'wiki-image-slot');
    const article = el('article', 'wiki-article');
    const heading = el('h1', '', title);
    heading.tabIndex = -1;
    article.append(heading);
    const loading = notice('Informationen werden geladen …');
    article.append(loading);
    content.append(hero, article);
    content.scrollTop = 0;
    heading.focus({preventScroll: true});
    status.textContent = `${title} wird geladen`;
    const source = external(title, 'Artikel im Splitterwiki öffnen ↗');
    source.className = 'wiki-source';
    article.append(source);
    try {
      const row = cache.get(title) || Object.values((await ask(`[[${title}]]|${properties.map(p => '?' + p).join('|')}`, signal)).results)[0];
      if (signal.aborted) return;
      loading.remove();
      if (!row || row.exists === '0') {
        article.insertBefore(notice('Für diesen Karteneintrag wurden keine Wiki-Daten gefunden.'), source);
        status.textContent = `Keine Daten für ${title}`;
        return;
      }
      cache.set(title, row);
      const p = row.printouts;
      if ((p.Hauptkategorie || []).some(item => value(item) === 'Publikation')) {
        let anthologies = [];
        const parents = (p['Enthalten in'] || []).map(value).filter(validTitle);
        if ((p.Basistyp || []).some(item => value(item) === 'Abenteuer') && parents.length) {
          try {
            const parentRows = Object.values((await ask(`${parents.map(title => `[[${title}]]`).join(' OR ')}|?Basistyp`, signal)).results);
            anthologies = parentRows.filter(parent => (parent.printouts.Basistyp || [])
              .some(type => value(type) === 'Anthologie')).map(parent => parent.fulltext);
          } catch (error) { if (!signal.aborted) console.warn('Anthologie nicht verfügbar:', error); }
          if (signal.aborted) return;
        }
        heading.textContent = publicationLabel({title: row.fulltext, types: (p.Basistyp || []).map(value),
          canon: (p.Kanon || []).map(value), heroGrades: (p.Heldengrad || []).map(value), anthologies});
      }
      const tags = el('div', 'wiki-tags');
      for (const item of [...(p.Hauptkategorie || []), ...(p.Rubrik || [])]) tags.append(el('span', '', value(item)));
      const description = el('p', 'wiki-description', plain(p.Kurzbeschreibung?.[0] || ''));
      const overview = el('p', 'wiki-overview', plain(p.Steckbrief?.[0] || ''));
      article.insertBefore(tags, source);
      article.insertBefore(description, source);
      if (overview.textContent && overview.textContent !== description.textContent) article.insertBefore(overview, source);
      const facts = el('dl', 'wiki-facts');
      for (const [key, label] of [['Basistyp', 'Publikationstyp'], ['Kanon', 'Kanon'], ['Heldengrad', 'Heldengrad'], ['Enthalten in', 'Enthalten in'], ['Handlungsorte', 'Handlungsorte'], ['GehörtZu', 'Liegt in'], ['Bevölkerungsanzahl', 'Einwohner'],
        ['Bevölkerung', 'Bevölkerung'], ['Oberhaupt', 'Oberhaupt'], ['Herrschaftsform', 'Herrschaft'],
        ['Verkehr', 'Verkehr'], ['Geburtsjahr', 'Entstanden'], ['AngrenzendZu', 'Angrenzend']]) {
        if (!p[key]?.length) continue;
        const dd = el('dd');
        for (const item of p[key]) {
          if (dd.childNodes.length) dd.append(document.createTextNode(' · '));
          dd.append(typeof item === 'object' && item.fulltext ? drill(item.fulltext) :
            document.createTextNode(typeof item === 'number' ? item.toLocaleString('de-DE') : plain(value(item))));
        }
        facts.append(el('dt', '', label), dd);
      }
      article.insertBefore(facts, source);
      if (p.Hauptkarte?.[0]) article.insertBefore(external(value(p.Hauptkarte[0]).replace(/^(?!Datei:|File:)/, 'Datei:'), 'Stadtplan / Karte ansehen ↗'), source);
      const filename = value(p.Profilbild?.[0] || p.Vorschaubild?.[0]);
      if (filename) void imageFor(filename, hero, signal);
      const relatedHost = el('section', 'wiki-related');
      article.append(relatedHost);
      void related(row.fulltext, relatedHost, signal);
      status.textContent = `${title} geladen`;
    } catch (error) {
      if (signal.aborted) return;
      loading.replaceWith(notice('Die Wiki-Daten konnten nicht geladen werden. Bitte prüfe deine Verbindung.', () => open(title)));
      status.textContent = 'Wiki-Daten konnten nicht geladen werden';
      console.warn('Wiki-Abfrage fehlgeschlagen:', error);
    }
  }
  function openPublications(names, publications, marker = null) {
    controller?.abort();
    if (marker) {
      selectedMarker?.classList.remove('is-selected');
      selectedMarker = originMarker = marker;
      marker.classList.add('is-selected');
      history = [];
    }
    history.push({names, publications});
    back.hidden = history.length < 2;
    panel.hidden = false;
    document.body.classList.add('wiki-open');
    const heading = el('h1', '', 'Publikationen');
    heading.tabIndex = -1;
    const article = el('article', 'wiki-article');
    article.append(heading, el('p', 'wiki-description', names.join(' · ')),
      el('p', '', `${publications.length} Publikationen an diesen Handlungsorten`));
    const list = el('div', 'wiki-related-list');
    for (const row of publications) {
      const button = drill(row.title, publicationLabel(row));
      button.append(el('small', '', [...row.types, ...(row.heroGrades || []), ...row.canon].join(' · ')));
      list.append(button);
    }
    article.append(list);
    content.replaceChildren(article);
    content.scrollTop = 0;
    heading.focus({preventScroll: true});
    status.textContent = `${publications.length} Publikationen`;
  }
  return {open, openPublications, close: closePanel};
}
