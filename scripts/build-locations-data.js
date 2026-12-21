#!/usr/bin/env node
/**
 * Build locations data — uses CountriesNow v2 API
 *  - Countries : GET /v2/countries?limit=250&fields=name,iso2,latitude,longitude
 *  - Cities    : GET /v2/countries/{iso2}/cities?limit=100&fields=name,latitude,longitude
 *                (cursor pagination handled automatically)
 */

const fs   = require('fs');
const path = require('path');

const API_BASE = 'https://countriesnow.space/v2';
const OUT_DIR  = path.join(__dirname, '..', 'locations-data');

function slugify(name) {
  return String(name).toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function request(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, {
      headers: { 'Accept': 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(json.message || json.error);
    return json;
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function fetchAllCountries() {
  const url = `${API_BASE}/countries?limit=250&fields=name,iso2,latitude,longitude`;
  const json = await request(url);
  return (json.data || []).map(c => ({
    name: c.name,
    iso2: c.iso2,
    lat: Number(c.latitude),
    lon: Number(c.longitude)
  })).filter(c => c.name && c.iso2 && isFinite(c.lat) && isFinite(c.lon))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function fetchCitiesForCountry(iso2) {
  const all = [];
  let cursor = null;
  let page = 0;

  do {
    const params = new URLSearchParams({
      limit: '100',
      fields: 'name,latitude,longitude'
    });
    if (cursor) params.set('cursor', cursor);

    const url = `${API_BASE}/countries/${iso2}/cities?${params.toString()}`;
    const json = await request(url);

    const batch = (json.data || []).map(c => ({
      name: c.name,
      lat: Number(c.latitude),
      lon: Number(c.longitude)
    })).filter(c => c.name && isFinite(c.lat) && isFinite(c.lon));

    all.push(...batch);
    cursor = json.meta && json.meta.nextCursor ? json.meta.nextCursor : null;
    page++;

    // Polite throttle between pages
    if (cursor) await sleep(200);

    // Safety cap: 200 pages × 100 = 20,000 cities max per country
    if (page >= 200) break;
  } while (cursor);

  return all.sort((a, b) => a.name.localeCompare(b.name));
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('Fetching countries (v2)...');
  const countries = await fetchAllCountries();
  fs.writeFileSync(path.join(OUT_DIR, 'countries.json'), JSON.stringify(countries));
  console.log(`  ✓ Saved ${countries.length} countries\n`);

  let totalCities = 0, skipped = 0, failed = [];

  for (let i = 0; i < countries.length; i++) {
    const c = countries[i];
    const slug = slugify(c.name);
    const filePath = path.join(OUT_DIR, `cities-${slug}.json`);
    const prefix = `[${String(i + 1).padStart(3)}/${countries.length}]`;

    if (fs.existsSync(filePath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (Array.isArray(existing) && existing.length > 0) {
          skipped++;
          console.log(`${prefix} ${c.name}: skipped (${existing.length} already saved)`);
          continue;
        }
      } catch (e) { /* rewrite empty/corrupt file */ }
    }

    process.stdout.write(`${prefix} ${c.name}...`);

    try {
      const cities = await fetchCitiesForCountry(c.iso2);
      if (cities.length === 0) {
        console.log(` ⚠️  0 cities`);
        failed.push({ country: c.name, error: 'Empty response' });
      } else {
        fs.writeFileSync(filePath, JSON.stringify(cities));
        totalCities += cities.length;
        console.log(` ✓ ${cities.length} cities`);
      }
    } catch (e) {
      console.log(` ✗ ${e.message}`);
      failed.push({ country: c.name, error: e.message });
    }

    await sleep(400); // ~2.5 req/s, safely under any rate limit
  }

  console.log('\n════════════════════════════════════════');
  console.log(`Total cities downloaded : ${totalCities}`);
  console.log(`Countries skipped       : ${skipped}`);
  console.log(`Failed                  : ${failed.length}`);
  if (failed.length) {
    failed.forEach(f => console.log(`  - ${f.country}: ${f.error}`));
  }
}

main().catch(err => { console.error('FATAL:', err); process.exit(1); });
