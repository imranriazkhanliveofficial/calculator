#!/usr/bin/env node
/**
 * build-locations-data.js
 * Downloads all countries + cities to static JSON files in /locations-data
 * Run:  node scripts/build-locations-data.js
 * Requires: Node.js 18+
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

async function post(endpoint, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(API_BASE + endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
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

  console.log('📥 Fetching countries…');
  const raw = await post('/countries/positions', {});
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
  console.log(`   ✓ ${countries.length} countries\n`);

  console.log('📥 Fetching cities for each country…');
  let totalCities = 0, skipped = 0, failed = [];
  const start = Date.now();

  for (let i = 0; i < countries.length; i++) {
    const c = countries[i];
    const slug = slugify(c.name);
    const filePath = path.join(OUT_DIR, `cities-${slug}.json`);
    const prefix = `   [${String(i + 1).padStart(3)}/${countries.length}]`;

    if (fs.existsSync(filePath)) {
      skipped++;
      process.stdout.write(`${prefix} ${c.name} (exists)\n`);
      continue;
    }

    process.stdout.write(`${prefix} ${c.name}…`);
    try {
      const rawCities = await post('/countries/cities/positions', { country: c.name });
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
      console.log(` ${cities.length} cities`);
    } catch (e) {
      failed.push({ country: c.name, error: e.message });
      console.log(` ✗ ${e.message}`);
    }

    await sleep(150); // polite throttle
  }

  fs.writeFileSync(
    path.join(OUT_DIR, 'index.json'),
    JSON.stringify({
      generated: new Date().toISOString(),
      countryCount: countries.length,
      cityCount: totalCities,
      countries: countries.map(c => ({
        name: c.name,
        iso2: c.iso2,
        file: `cities-${slugify(c.name)}.json`
      }))
    }, null, 2)
  );

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`\n✅ Done in ${elapsed}s`);
  console.log(`   Countries : ${countries.length}`);
  console.log(`   Cities    : ${totalCities}`);
  console.log(`   Skipped   : ${skipped}`);
  if (failed.length) {
    console.log(`   Failed    : ${failed.length}`);
    failed.forEach(f => console.log(`   - ${f.country}: ${f.error}`));
  }
}

main().catch(err => { console.error('❌ Fatal:', err); process.exit(1); });
