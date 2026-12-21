/**
 * LocationsAPI — dual-mode country/city lookup for static hosting
 *
 * Modes:
 *   'auto'   — try static files in ./locations-data/, fall back to API
 *   'static' — only local JSON files (fully independent)  ← Path B
 *   'api'    — only countriesnow.space
 */
(function (global) {
  'use strict';

  var config = {
    mode: 'auto',
    apiBase: 'https://countriesnow.space/api/v0.1',
    staticBase: './locations-data',
    timeout: 12000,
    cacheEnabled: true,
    cacheTTL: 30 * 24 * 60 * 60 * 1000
  };

  var CACHE_PREFIX = 'locapi:';
  var memCache = {};

  function lsGet(key) {
    if (!config.cacheEnabled) return null;
    try {
      var raw = global.localStorage.getItem(CACHE_PREFIX + key);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (obj.expires && Date.now() > obj.expires) {
        global.localStorage.removeItem(CACHE_PREFIX + key);
        return null;
      }
      return obj.data;
    } catch (e) { return null; }
  }

  function lsSet(key, data) {
    if (!config.cacheEnabled) return;
    try {
      global.localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({
        expires: Date.now() + config.cacheTTL,
        data: data
      }));
    } catch (e) {}
  }

  function clearCache() {
    memCache = {};
    try {
      var keys = [];
      for (var i = 0; i < global.localStorage.length; i++) {
        var k = global.localStorage.key(i);
        if (k && k.indexOf(CACHE_PREFIX) === 0) keys.push(k);
      }
      keys.forEach(function (k) { global.localStorage.removeItem(k); });
    } catch (e) {}
  }

  function fetchWithTimeout(url, options) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, config.timeout);
    var opts = Object.assign({}, options, { signal: controller.signal });
    return fetch(url, opts).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }, function (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') throw new Error('Request timed out');
      throw err;
    });
  }

  function fetchStatic(filename) {
    return fetchWithTimeout(config.staticBase.replace(/\/$/, '') + '/' + filename, { method: 'GET' });
  }

  function fetchAPI(path, body) {
    return fetchWithTimeout(config.apiBase.replace(/\/$/, '') + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (json) {
      if (json.error) throw new Error(json.msg || 'API error');
      return json.data;
    });
  }

  function slugify(name) {
    return String(name).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function normalizeCountry(c) {
    return {
      name: c.name,
      iso2: c.iso2 || '',
      iso3: c.iso3 || '',
      lat: Number(c.lat),
      lon: Number(c.long != null ? c.long : c.lon)
    };
  }

  function normalizeCity(c) {
    return {
      name: c.name,
      lat: Number(c.lat),
      lon: Number(c.long != null ? c.long : c.lon)
    };
  }

  function valid(e) {
    return e && e.name && isFinite(e.lat) && isFinite(e.lon);
  }

  function byName(a, b) { return a.name.localeCompare(b.name); }

  function modesFor() {
    if (config.mode === 'static') return ['static'];
    if (config.mode === 'api')    return ['api'];
    return ['static', 'api'];
  }

  function loadCountries() {
    var modes = modesFor();
    function tryMode(i) {
      if (i >= modes.length) return Promise.reject(new Error('All country sources failed'));
      var m = modes[i];
      var promise = m === 'static'
        ? fetchStatic('countries.json')
        : fetchAPI('/countries/positions', {});
      return promise.then(function (data) {
        if (!Array.isArray(data) || !data.length) throw new Error('Empty list');
        return data.map(normalizeCountry).filter(valid).sort(byName);
      }).catch(function (err) {
        console.warn('[LocationsAPI] ' + m + ' failed:', err.message);
        return tryMode(i + 1);
      });
    }
    return tryMode(0);
  }

  function loadCities(countryName) {
    var modes = modesFor();
    var slug = slugify(countryName);
    function tryMode(i) {
      if (i >= modes.length) return Promise.reject(new Error('All city sources failed'));
      var m = modes[i];
      var promise = m === 'static'
        ? fetchStatic('cities-' + slug + '.json')
        : fetchAPI('/countries/cities/positions', { country: countryName });
      return promise.then(function (data) {
        if (!Array.isArray(data)) throw new Error('Invalid response');
        return data.map(normalizeCity).filter(valid).sort(byName);
      }).catch(function (err) {
        console.warn('[LocationsAPI] ' + m + ' failed for ' + countryName + ':', err.message);
        return tryMode(i + 1);
      });
    }
    return tryMode(0);
  }

  function getCountries() {
    var key = 'countries';
    if (memCache[key]) return Promise.resolve(memCache[key]);
    var cached = lsGet(key);
    if (cached) { memCache[key] = cached; return Promise.resolve(cached); }
    return loadCountries().then(function (data) {
      memCache[key] = data;
      lsSet(key, data);
      return data;
    });
  }

  function getCities(countryName) {
    if (!countryName) return Promise.reject(new Error('Country name required'));
    var key = 'cities:' + countryName;
    if (memCache[key]) return Promise.resolve(memCache[key]);
    var cached = lsGet(key);
    if (cached) { memCache[key] = cached; return Promise.resolve(cached); }
    return loadCities(countryName).then(function (data) {
      memCache[key] = data;
      lsSet(key, data);
      return data;
    });
  }

  function configure(opts) {
    if (opts.mode)         config.mode = opts.mode;
    if (opts.apiBase)      config.apiBase = opts.apiBase.replace(/\/$/, '');
    if (opts.staticBase)   config.staticBase = opts.staticBase.replace(/\/$/, '');
    if (opts.timeout)      config.timeout = opts.timeout;
    if (opts.cacheTTL)     config.cacheTTL = opts.cacheTTL;
    if (opts.cacheEnabled != null) config.cacheEnabled = !!opts.cacheEnabled;
  }

  global.LocationsAPI = {
    getCountries: getCountries,
    getCities: getCities,
    clearCache: clearCache,
    configure: configure,
    version: '2.0.0'
  };

})(window);
