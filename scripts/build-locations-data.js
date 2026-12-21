#!/usr/bin/env node
/**
 * Build locations data — uses the gzipped release asset from dr5hn
 * Source: https://github.com/dr5hn/countries-states-cities-database (ODbL)
 * Downloads json-cities.json.gz, decompresses, splits by country
 */

const fs   = require('fs');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

const gunzip = promisify(zlib.gunzip);
const OUT_DIR = path.join(__dirname, '..', 'locations-data');

// Direct URL to the gzipped release asset
const CITIES_GZ_URL = 'https://github.com/dr5hn/countries-states-cities-database/releases/latest/download/json-cities.json.gz';

async function downloadAndDecompress(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000); // 60s timeout
  try {
    console.log('Downloading cities data...');
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    console.log(`  ✓ Downloaded ${(buffer.length / 1024 / 1024).toFixed(1)} MB`);

    console.log('Decompressing...');
    const decompressed = await gunzip(buffer);
    console.log(`  ✓ Decompressed to ${(decompressed.length / 1024 / 1024).toFixed(1)} MB`);

    return JSON.parse(decompressed.toString('utf8'));
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1. Download and parse the cities data
  const citiesRaw = await downloadAndDecompress(CITIES_GZ_URL);
  console.log(`  ✓ Parsed ${citiesRaw.length} cities`);

  // 2. Group by country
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

  // 3. Write one JSON file per country
  let written = 0;
  for (const [countryName, cities] of Object.entries(byCountry)) {
    const slug = countryName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const filePath = path.join(OUT_DIR, `cities-${slug}.json`);
    fs.writeFileSync(filePath, JSON.stringify(cities));
    written++;
    if (written % 50 === 0) {
      console.log(`  ... ${written} country files written`);
    }
  }

  console.log(`\n✅ Done. ${written} country city-files generated.`);
  console.log(`   Saved in: ${OUT_DIR}`);
}

main().catch(err => { console.error('❌ Fatal:', err); process.exit(1); });
