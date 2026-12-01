import {publicationLabel, isFanPublication} from './publication-data.js';

const intersects = (a, b, gap = 5) => a.x < b.x + b.width + gap && a.x + a.width + gap > b.x
  && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
const inside = (r, size) => r.x >= 4 && r.y >= 4 && r.x + r.width <= size.width - 4 && r.y + r.height <= size.height - 4;

// Work in screen pixels: nearby count badges merge before titles are considered.
// Reserve every compact badge first so expanding one title cannot cover another.
export function layoutPublications(items, size, measure, obstacles = []) {
  if (size.width < 60 || size.height < 40) return [];
  const groups = items.filter(p => p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height)
    .map(p => ({...p, members: [p], rows: new Map(p.rows.map(row => [row.title, row])), names: new Set(p.names)}));
  function compact(group) {
    const width = Math.max(34, 20 + String(group.rows.size).length * 8)
      + ([...group.rows.values()].some(isFanPublication) ? 16 : 0);
    return {x: Math.max(4, Math.min(size.width - width - 4, group.x + 10)),
      y: Math.max(4, Math.min(size.height - 28, group.y - 30)), width, height: 24};
  }
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i], b = groups[j];
      if (!intersects(compact(a), compact(b), 8)) continue;
      a.members.push(...b.members);
      a.x = a.members.reduce((sum, p) => sum + p.x, 0) / a.members.length;
      a.y = a.members.reduce((sum, p) => sum + p.y, 0) / a.members.length;
      for (const [title, row] of b.rows) a.rows.set(title, row);
      for (const name of b.names) a.names.add(name);
      groups.splice(j, 1);
      changed = true;
      break outer;
    }
  }
  for (const group of groups) group.rect = compact(group);
  // Small lists get first chance to expand, with deterministic tie-breaking.
  groups.sort((a, b) => a.rows.size - b.rows.size || a.y - b.y || a.x - b.x);
  const occupied = [...obstacles];
  for (const group of groups) {
    const rows = [...group.rows.values()].sort((a, b) => a.title.localeCompare(b.title, 'de'));
    const width = Math.max(80, ...rows.map(row => measure(publicationLabel(row)) + 28));
    const height = rows.length * 20 + 4;
    const candidates = [
      {x: group.rect.x, y: group.rect.y + 24 - height},
      {x: group.rect.x, y: group.rect.y},
      {x: group.x - width - 10, y: group.rect.y + 24 - height},
      {x: group.x - width - 10, y: group.y + 10}
    ].map(p => ({...p, width, height}));
    const otherBadges = groups.filter(other => other !== group).map(other => other.rect);
    const expanded = candidates.find(rect => inside(rect, size)
      && ![...occupied, ...otherBadges].some(other => intersects(rect, other)));
    if (expanded) { group.rect = expanded; group.expanded = true; }
    occupied.push(group.rect);
    group.rows = rows;
    group.names = [...group.names];
  }
  return groups;
}
