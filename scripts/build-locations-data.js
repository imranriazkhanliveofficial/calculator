#!/usr/bin/env node
/**
 * Build locations data — uses GET requests as required by the current API
 */

const fs   = require('fs');
const path = require('path');

const API_BASE = 'https://countriesnow.space/api/v0.1';
const OUT_DIR  = path.join(__dirname, '..', 'locations-data');

function slugify(name) {
  return String(name).toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function get(endpoint) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(API_BASE + endpoint, {
      method: 'GET', // Correct method
      headers: { 'Accept': 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(json.msg || 'API error');
    return json.data;
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('Fetching countries...');
  const raw = await get('/countries/positions');
  const countries = raw
    .map(c => ({
      name: c.name,
      iso2: c.iso2 || '',
      lat: Number(c.lat),
      lon: Number(c.long != null ? c.long : c.lon)
    }))
    .filter(c => c.name && isFinite(c.lat) && isFinite(c.lon))
    .sort((a, b) => a.name.localeCompare(b.name));

  fs.writeFileSync(path.join(OUT_DIR, 'countries.json'), JSON.stringify(countries));
  console.log(`  Saved ${countries.length} countries`);

  let totalCities = 0, skipped = 0, failed = [];

  for (let i = 0; i < countries.length; i++) {
    const c = countries[i];
    const slug = slugify(c.name);
    const filePath = path.join(OUT_DIR, `cities-${slug}.json`);

    if (fs.existsSync(filePath)) { skipped++; continue; }

    try {
      // Use the /q variant for a specific country, which is still GET
      const rawCities = await get(`/countries/cities/q?country=${encodeURIComponent(c.name)}`);
      const cities = rawCities
        .map(x => ({
          name: x.name,
          lat: Number(x.lat),
          lon: Number(x.long != null ? x.long : x.lon)
        }))
        .filter(x => x.name && isFinite(x.lat) && isFinite(x.lon))
        .sort((a, b) => a.name.localeCompare(b.name));

      fs.writeFileSync(filePath, JSON.stringify(cities));
      totalCities += cities.length;
      console.log(`[${i+1}/${countries.length}] ${c.name}: ${cities.length} cities`);
    } catch (e) {
      failed.push({ country: c.name, error: e.message });
      console.log(`[${i+1}/${countries.length}] ${c.name}: FAILED ${e.message}`);
    }

    await sleep(150);
  }

  console.log(`Done. ${totalCities} cities, ${skipped} skipped, ${failed.length} failed`);
  if (failed.length) {
    failed.forEach(f => console.log(`  - ${f.country}: ${f.error}`));
  }
}

main().catch(err => { console.error('Fatal:', err); process.exit(1); });
