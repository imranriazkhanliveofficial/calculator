#!/usr/bin/env node
/**
 * Build locations data
 *  - Countries : raw json/countries.json (not gzipped)
 *  - Cities    : gzipped release asset json-cities.json.gz
 */

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

const gunzip = promisify(zlib.gunzip);
const OUT_DIR = path.join(__dirname, '..', 'locations-data');

// Countries: raw file from the repo (no .gz release asset exists)
const COUNTRIES_URL = 'https://raw.githubusercontent.com/dr5hn/countries-states-cities-database/master/json/countries.json';

// Cities: gzipped release asset (confirmed working)
const CITIES_URL = 'https://github.com/dr5hn/countries-states-cities-database/releases/latest/download/json-cities.json.gz';

async function downloadJson(url, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    console.log(`Downloading ${label}...`);
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const text = await res.text();
    console.log(`  ✓ ${label}: ${(text.length / 1024 / 1024).toFixed(1)} MB`);
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function downloadGzJson(url, label) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 120000);
  try {
    console.log(`Downloading ${label}...`);
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    console.log(`  ✓ ${label}: ${(buffer.length / 1024 / 1024).toFixed(1)} MB (compressed)`);

    const decompressed = await gunzip(buffer);
    console.log(`  ✓ decompressed to ${(decompressed.length / 1024 / 1024).toFixed(1)} MB`);

    return JSON.parse(decompressed.toString('utf8'));
  } finally {
    clearTimeout(timer);
  }
}

function slugify(name) {
  return String(name).toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  /* ---------- COUNTRIES ---------- */
  console.log('===== COUNTRIES =====');
  const countriesRaw = await downloadJson(COUNTRIES_URL, 'countries');
  console.log(`  ✓ parsed ${countriesRaw.length} countries`);

  const countries = countriesRaw
    .map(c => ({
      name: c.name,
      iso2: c.iso2 || '',
      lat: Number(c.latitude),
      lon: Number(c.longitude)
    }))
    .filter(c => c.name && isFinite(c.lat) && isFinite(c.lon))
    .sort((a, b) => a.name.localeCompare(b.name));

  fs.writeFileSync(path.join(OUT_DIR, 'countries.json'), JSON.stringify(countries));
  console.log(`  ✓ wrote countries.json (${countries.length} entries)`);

  /* ---------- CITIES ---------- */
  console.log('\n===== CITIES =====');
  const citiesRaw = await downloadGzJson(CITIES_URL, 'cities');
  console.log(`  ✓ parsed ${citiesRaw.length} cities`);

  console.log('Grouping by country...');
  const byCountry = {};
  for (const city of citiesRaw) {
    const countryName = city.country_name;
    if (!countryName) continue;
    if (!byCountry[countryName]) byCountry[countryName] = [];
    byCountry[countryName].push({
      name: city.name,
      lat: Number(city.latitude),
      lon: Number(city.longitude)
    });
  }

  let written = 0;
  for (const [countryName, cities] of Object.entries(byCountry)) {
    const slug = slugify(countryName);
    fs.writeFileSync(
      path.join(OUT_DIR, `cities-${slug}.json`),
      JSON.stringify(cities.sort((a, b) => a.name.localeCompare(b.name)))
    );
    written++;
    if (written % 50 === 0) console.log(`  ... ${written} country files written`);
  }

  console.log(`\n✅ Done.`);
  console.log(`   countries.json : ${countries.length} countries`);
  console.log(`   cities-*.json  : ${written} files`);
  console.log(`   saved in       : ${OUT_DIR}`);
}

main().catch(err => { console.error('❌ Fatal:', err); process.exit(1); });
