import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const OUT = process.argv[2] ?? 'out';
const API = 'https://data.gov.rs/api/1/datasets/';
const PREFIX = 'cenovnici-proizvoda-prema-pravilniku-o-uslovima-sadrzaju-i-nacinu-objavljivanja-cenovnika-';
const SOURCES = [
  { dataset: PREFIX + 'delhaize-serbia-doo-beograd', chains: { maxi: { name: 'Maxi', formats: ['Maxi', 'Mega Maxi'] } } },
  { dataset: PREFIX + 'lidl', chains: { lidl: { name: 'Lidl', formats: ['*'] } } },
  {
    dataset: PREFIX + 'idea-marketi-doo',
    chains: { idea: { name: 'Idea', formats: ['IDEA'] }, roda: { name: 'Roda', formats: ['RODA'] }, mercator: { name: 'Mercator', formats: ['MERCATOR'] } },
  },
  { dataset: PREFIX + 'univerexport-export-import-doo-1', chains: { univerexport: { name: 'Univerexport', formats: ['*'] } } },
  { dataset: PREFIX + 'gomex-doo', chains: { gomex: { name: 'Gomex', formats: ['*'] } } },
];
const SAME_AS = { roda: 'idea', mercator: 'idea' };
const JSON_TIMEOUT_MS = 30_000;
const CSV_TIMEOUT_MS = 180_000;
const NAME_ORDER = ['lidl', 'maxi', 'gomex', 'idea', 'roda', 'mercator', 'univerexport'];

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'dj').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const COLS = {
  catId: 'kategorija', cat: 'naziv kategorije', name: 'naziv proizvoda', brand: 'robna marka', barcode: 'barkod proizvoda',
  unit: 'jedinica mere', format: 'naziv trgovca formata', date: 'datum cenovnika', regular: 'redovna cena',
  unitPrice: 'cena po jedinici mere', promo: 'snizena cena', promoFrom: 'datum pocetka snizenja', promoTo: 'datum kraja snizenja', kind: 'vrsta cenovnika',
};

const num = (s) => {
  const n = Number(String(s ?? '').trim().replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};
const iso = (s) => {
  const m = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/.exec(String(s ?? '').trim());
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
};
const today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);

function splitLine(line) {
  if (!line.includes('"')) return line.split(';');
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ';') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(JSON_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
async function readCsv(url, onRow) {
  const r = await fetch(url, { signal: AbortSignal.timeout(CSV_TIMEOUT_MS) });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const decoder = new TextDecoder('utf-8');
  let buf = '', idx = null, lines = 0;
  const handle = (raw) => {
    const line = raw.replace(/\r$/, '').replace(/^﻿/, '');
    if (!line.trim()) return;
    const cells = splitLine(line);
    if (!idx) {
      const names = cells.map(norm);
      idx = Object.fromEntries(Object.entries(COLS).map(([k, label]) => [k, names.indexOf(label)]));
      if (idx.barcode < 0 || idx.regular < 0 || idx.kind < 0) throw new Error(`${url}: not an official price list (header: ${line.slice(0, 120)})`);
      return;
    }
    lines++;
    const row = {};
    for (const [k, i] of Object.entries(idx)) row[k] = i >= 0 ? (cells[i] ?? '').trim() : '';
    onRow(row);
  };
  for await (const chunk of r.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      handle(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
    }
  }
  buf += decoder.decode();
  if (buf) handle(buf);
  return { lines, lastModified: r.headers.get('last-modified') };
}

const products = new Map();
const cats = [];
const catIndex = (c) => {
  const key = norm(c);
  let i = cats.findIndex((x) => norm(x) === key);
  if (i < 0) i = cats.push(c) - 1;
  return i;
};
const chainsMeta = {};
const problems = [];

for (const src of SOURCES) {
  let ds;
  try {
    ds = await getJson(API + src.dataset + '/');
  } catch (e) {
    problems.push(String(e.message ?? e));
    continue;
  }
  const csvs = ds.resources.filter((r) => /csv/i.test(r.format) || /\.csv(\?|$)/i.test(r.url));
  let used = false;
  for (const res of csvs) {
    const latest = new Map();
    try {
      const info = await readCsv(res.url, (row) => {
        if (!/vaz/i.test(norm(row.kind))) return;
        const barcode = row.barcode.replace(/\D/g, '').replace(/^0+(?=\d{8,}$)/, '');
        if (barcode.length < 8) return;
        for (const [id, ch] of Object.entries(src.chains)) {
          if (!ch.formats.includes('*') && !ch.formats.some((f) => norm(f) === norm(row.format))) continue;
          const regular = num(row.regular);
          if (!regular) continue;
          const promo = num(row.promo);
          const from = iso(row.promoFrom), to = iso(row.promoTo);
          const promoActive = promo > 0 && promo < regular && (!from || from <= today) && (!to || to >= today);
          const price = promoActive ? promo : regular;
          const key = `${id}|${barcode}`;
          const prev = latest.get(key);
          const date = iso(row.date);
          if (prev && (prev.date > date || (prev.date === date && prev.price <= price))) continue;
          latest.set(key, { id, barcode, row, date, price, regular, promoTo: promoActive ? to : '', unitPrice: num(row.unitPrice) });
        }
      });
      if (!latest.size) continue;
      used = true;
      for (const v of latest.values()) {
        let p = products.get(v.barcode);
        if (!p) products.set(v.barcode, (p = { names: {}, brand: v.row.brand, cat: catIndex(v.row.cat || v.row.catId), unit: v.row.unit, prices: {} }));
        p.names[v.id] = v.row.name;
        if (!p.brand && v.row.brand) p.brand = v.row.brand;
        p.prices[v.id] = [v.price, v.regular, v.promoTo, v.unitPrice, v.date];
      }
      for (const id of Object.keys(src.chains)) {
        const count = [...latest.values()].filter((v) => v.id === id).length;
        if (count) chainsMeta[id] = { name: src.chains[id].name, count, source: res.url, dataset: ds.page, lastModified: info.lastModified };
      }
      console.log(`${src.dataset}: ${res.url} -> ${info.lines} rows, ${latest.size} current prices`);
    } catch (e) {
      problems.push(String(e.message ?? e));
    }
  }
  if (!used) problems.push(`${src.dataset}: no current price list`);
}

// Fall back to the previous build for chains that failed this time, so one broken
// source does not silently drop a chain from the published data.
async function loadPrevious() {
  try {
    return JSON.parse(await readFile(`${OUT}/prices.json`, 'utf8'));
  } catch {
    return null;
  }
}
async function loadPreviousStatus() {
  try {
    return JSON.parse(await readFile(`${OUT}/status.json`, 'utf8'));
  } catch {
    return null;
  }
}
const prevData = await loadPrevious();
const prevStatus = await loadPreviousStatus();
for (const src of SOURCES) {
  for (const [id, ch] of Object.entries(src.chains)) {
    if (chainsMeta[id]) continue;
    const prevChain = prevData?.chains?.find((c) => c.id === id);
    const idx = prevData?.chains?.findIndex((c) => c.id === id) ?? -1;
    if (!prevChain) {
      console.warn(`WARNING: ${ch.name}: no fresh data and no previous data to fall back to; chain omitted`);
      problems.push(`${ch.name}: dropped (no fresh data, no previous data)`);
      continue;
    }
    const baseIdx = SAME_AS[id] ? prevData.chains.findIndex((c) => c.id === SAME_AS[id]) : -1;
    let restored = 0;
    for (const [barcode, name, brandIdx, catIdx, unit, offers] of prevData.products) {
      // Roda/Mercator offers are omitted when identical to Idea, so reuse Idea's offer in that case.
      const offer = offers.find((o) => o[0] === idx) ?? (baseIdx >= 0 ? offers.find((o) => o[0] === baseIdx) : null);
      if (!offer) continue;
      const [, price, regular, promoEnd] = offer;
      let p = products.get(barcode);
      if (!p) products.set(barcode, (p = { names: {}, brand: prevData.brands[brandIdx] ?? '', cat: catIndex(prevData.cats[catIdx] ?? ''), unit, prices: {} }));
      p.names[id] = name;
      // Previous files keep only "MM-DD" for the promo end; pad it so the later slice(5) works unchanged.
      p.prices[id] = [price, regular ?? price, promoEnd ? `0000-${promoEnd}` : '', 0, ''];
      restored++;
    }
    console.warn(`WARNING: ${ch.name}: fetch failed, reusing previous data (${restored} products)`);
    problems.push(`${ch.name}: stale data reused from previous build`);
    chainsMeta[id] = {
      name: ch.name,
      count: restored,
      source: prevStatus?.chains?.[id]?.source ?? '',
      dataset: prevChain.dataset,
      lastModified: prevStatus?.chains?.[id]?.lastModified ?? null,
      stale: true,
    };
  }
}

const pretty = (s) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);
const chainIds = Object.keys(chainsMeta);
const brands = [];
const brandIdx = new Map();
const brandOf = (b) => {
  if (!b) return -1;
  const k = norm(b);
  if (!brandIdx.has(k)) brandIdx.set(k, brands.push(pretty(b)) - 1);
  return brandIdx.get(k);
};
const list = [...products.entries()].map(([barcode, p]) => {
  const nameFrom = NAME_ORDER.find((c) => p.names[c] && p.names[c] !== p.names[c].toUpperCase()) ?? NAME_ORDER.find((c) => p.names[c]);
  const offers = [];
  for (const [c, [price, regular, promoTo]] of Object.entries(p.prices)) {
    const base = SAME_AS[c] && p.prices[SAME_AS[c]];
    if (base && base[0] === price) continue;
    offers.push(regular !== price ? [chainIds.indexOf(c), price, regular, promoTo.slice(5)] : [chainIds.indexOf(c), price]);
  }
  const units = Object.values(p.prices).map((x) => x[3]).filter(Boolean);
  return [barcode, pretty(p.names[nameFrom]), brandOf(p.brand), p.cat, p.unit.toLowerCase(), offers, units.length ? Math.min(...units) : 0];
});
list.sort((a, b) => b[5].length - a[5].length || a[1].localeCompare(b[1], 'sr'));

const data = {
  v: 2,
  updated: new Date().toISOString(),
  chains: chainIds.map((id) => ({ id, name: chainsMeta[id].name, sameAs: SAME_AS[id] ?? null, count: chainsMeta[id].count, dataset: chainsMeta[id].dataset })),
  cats,
  brands,
  products: list,
};
const json = JSON.stringify(data);
await mkdir(OUT, { recursive: true });
await writeFile(`${OUT}/prices.json`, json);
const hash = createHash('sha1').update(JSON.stringify(list)).digest('hex').slice(0, 12);
await writeFile(`${OUT}/status.json`, JSON.stringify({ updated: data.updated, hash, products: list.length, chains: chainsMeta, problems }, null, 2));
console.log(`Done: ${list.length} products, ${(json.length / 1e6).toFixed(2)} MB, problems: ${problems.length}`);
if (!list.length) process.exit(1);
