#!/usr/bin/env node
/**
 * Build locations data — downloads static JSON dataset from GitHub
 * Dataset: siberfx/countries-states-cities-database (ODbL)
 * No API calls at runtime.
 */

const fs   = require('fs');
const path = require('path');

const OUT_DIR = path.join(__dirname, '..', 'locations-data');

// Raw GitHub URL for the cities dataset (JSON format)
const CITIES_URL = 'https://raw.githubusercontent.com/siberfx/countries-states-cities-database/master/json/cities.json';
const COUNTRIES_URL = 'https://raw.githubusercontent.com/siberfx/countries-states-cities-database/master/json/countries.json';

async function download(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('Downloading countries...');
  const countriesRaw = await download(COUNTRIES_URL);
  console.log(`  ✓ ${countriesRaw.length} countries`);

  // Save countries.json in our expected format
  const countries = countriesRaw.map(c => ({
    name: c.name,
    iso2: c.iso2,
    lat: Number(c.latitude),
    lon: Number(c.longitude)
  })).filter(c => c.name && c.iso2 && isFinite(c.lat) && isFinite(c.lon))
    .sort((a, b) => a.name.localeCompare(b.name));

  fs.writeFileSync(path.join(OUT_DIR, 'countries.json'), JSON.stringify(countries));

  console.log('Downloading cities (this may take a moment)...');
  const citiesRaw = await download(CITIES_URL);
  console.log(`  ✓ ${citiesRaw.length} cities downloaded`);

  // Group cities by country name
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

  // Write one file per country
  let written = 0;
  for (const [countryName, cities] of Object.entries(byCountry)) {
    const slug = countryName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const filePath = path.join(OUT_DIR, `cities-${slug}.json`);
    fs.writeFileSync(filePath, JSON.stringify(cities));
    written++;
    if (written % 50 === 0) console.log(`  ... ${written} country files written`);
  }

  console.log(`\n✅ Done. ${countries.length} countries and ${written} city files saved to locations-data/`);
}

main().catch(err => { console.error('FATAL:', err); process.exit(1); });
