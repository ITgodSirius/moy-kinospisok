// Accept a researched card as JSON on standard input, preserving its original added date.
import { readFile, rename, writeFile, open, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { root } from './public-files.mjs';
import { fetchSeasons, mergeSeasons } from './series-schedule.mjs';
let input = '';
for await (const chunk of process.stdin) input += chunk;
const entry = JSON.parse(input);
if (entry.origin != null && !['russian', 'foreign'].includes(entry.origin)) {
  throw new Error('Проверьте категорию страны производства.');
}
if (!/^tmdb-(movie-\d+|tv-\d+-s\d+)$/.test(entry.id) || !entry.title || !entry.description ||
    !['series','movie'].includes(entry.type) || !['waiting','available','backlog'].includes(entry.status) ||
    !Array.isArray(entry.genres) || !Array.isArray(entry.studios) || (entry.platforms != null && !Array.isArray(entry.platforms)) || !entry.poster ||
    (entry.type === 'series' && (!Number.isInteger(entry.season) || !entry.id.endsWith('-s' + entry.season)))) {
  throw new Error('Проверьте обязательные поля и стабильный ID карточки.');
}
const file = new URL('catalog.json', root);
const seriesId = entry.type === 'series' ? entry.id.split('-')[2] : null;
let schedule = [];
if (seriesId) {
  if (process.argv.includes('--verified-seasons')) {
    if (!entry.seasons?.some(s => s.number === entry.season)) throw new Error('Передайте проверенное расписание сериала.');
  } else {
    schedule = await fetchSeasons(seriesId);
  }
}
const lock = new URL('catalog.json.lock', root);
const guard = await open(lock, 'wx');
const temp = new URL('catalog.' + randomUUID() + '.tmp', root);
try {
  const entries = JSON.parse(await readFile(file, 'utf8'));
  const ix = entries.findIndex(i => i.id === entry.id);
  const existing = entries[ix];
  if (!entry.trailer && (!existing || existing.trailer)) {
    throw new Error('В карточке обязательна ссылка на трейлер или тизер.');
  }
  if (entry.dorama === undefined && existing?.dorama === true) entry.dorama = true;
  if (entry.origin === undefined) entry.origin = existing?.origin ?? null;
  if (seriesId) {
    const siblings = entries.filter(i => i.id.startsWith('tmdb-tv-' + seriesId + '-s'));
    const seasons = mergeSeasons(...siblings.map(i => i.seasons || []), schedule,
      [{ number: entry.season, releaseDate: entry.releaseDate }], entry.seasons || []);
    for (const sibling of siblings) sibling.seasons = seasons;
    entry.seasons = seasons;
    entry.sources = { ...entry.sources, seasons: 'https://www.themoviedb.org/tv/' + seriesId + '/seasons' };
  }
  const now = new Date();
  const localDate = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0,10);
  entry.addedDate = existing ? existing.addedDate : localDate;
  if (!existing || existing.status !== entry.status) {
    // A waiting card already entered the releases list on its premiere day.
    if (existing?.status === 'waiting' && entry.status === 'available' &&
        existing.releaseDate && existing.releaseDate <= localDate) {
      const previous = existing.statusAddedAt ?? (existing.addedDate + 'T00:00:00');
      entry.statusAddedAt = new Date(Math.max(Date.parse(previous), Date.parse(existing.releaseDate + 'T00:00:00'))).toISOString();
    } else {
      entry.statusAddedAt = now.toISOString();
    }
  } else {
    entry.statusAddedAt = existing.statusAddedAt;
  }
  if (ix < 0) entries.unshift(entry); else entries[ix] = entry;
  await writeFile(temp, JSON.stringify(entries, null, 2) + '\n', {flag:'wx'});
  await rename(temp,file);
} finally {
  await guard.close();
  await unlink(lock);
  await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
}
