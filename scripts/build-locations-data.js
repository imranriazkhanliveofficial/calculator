#!/usr/bin/env node
/**
 * Build locations data
 *  - Countries: GET  /countries/positions
 *  - Cities:    POST /countries/cities/positions  { country: "..." }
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

async function request(endpoint, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(API_BASE + endpoint, {
      ...options,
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

function get(endpoint) {
  return request(endpoint, { method: 'GET', headers: { 'Accept': 'application/json' } });
}

function post(endpoint, body) {
  return request(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(body)
  });
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function getCitiesWithRetry(countryName) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await post('/countries/cities/positions', { country: countryName });
    } catch (e) {
      if (e.message.includes('429')) {
        console.log(`\n    429 rate limit — waiting 60s before retry ${attempt + 1}/3`);
        await sleep(60000);
        continue;
      }
      throw e;
    }
  }
  throw new Error('Rate limit persisted after 3 retries');
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('Fetching countries (GET /countries/positions)...');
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
  console.log(`  ✓ Saved ${countries.length} countries\n`);

  let totalCities = 0, skipped = 0, overwrittenEmpty = 0, failed = [];

  for (let i = 0; i < countries.length; i++) {
    const c = countries[i];
    const slug = slugify(c.name);
    const filePath = path.join(OUT_DIR, `cities-${slug}.json`);
    const prefix = `[${String(i + 1).padStart(3)}/${countries.length}]`;

    // Skip only files that already contain real data
    if (fs.existsSync(filePath)) {
      try {
        const existing = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        if (Array.isArray(existing) && existing.length > 0) {
          skipped++;
          console.log(`${prefix} ${c.name}: skipped (${existing.length} cities already saved)`);
          continue;
        }
        overwrittenEmpty++;
      } catch (e) {
        overwrittenEmpty++;
      }
    }

    process.stdout.write(`${prefix} ${c.name}...`);

    try {
      const rawCities = await getCitiesWithRetry(c.name);
      const cities = (rawCities || [])
        .map(x => ({
          name: x.name,
          lat: Number(x.lat),
          lon: Number(x.long != null ? x.long : x.lon)
        }))
        .filter(x => x.name && isFinite(x.lat) && isFinite(x.lon))
        .sort((a, b) => a.name.localeCompare(b.name));

      if (cities.length === 0) {
        console.log(` ⚠️  0 cities returned`);
        failed.push({ country: c.name, error: 'Empty response from API' });
      } else {
        fs.writeFileSync(filePath, JSON.stringify(cities));
        totalCities += cities.length;
        console.log(` ✓ ${cities.length} cities`);
      }
    } catch (e) {
      console.log(` ✗ ${e.message}`);
      failed.push({ country: c.name, error: e.message });
    }

    await sleep(500); // 2 requests/sec — safely under the 220/min limit
  }

  console.log('\n════════════════════════════════════════');
  console.log(`Total cities downloaded   : ${totalCities}`);
  console.log(`Countries skipped         : ${skipped}`);
  console.log(`Empty files being replaced: ${overwrittenEmpty}`);
  console.log(`Failed                    : ${failed.length}`);

  if (failed.length) {
    console.log('\nFailed countries:');
    failed.forEach(f => console.log(`  - ${f.country}: ${f.error}`));
  }
}

main().catch(err => { console.error('FATAL:', err); process.exit(1); });
