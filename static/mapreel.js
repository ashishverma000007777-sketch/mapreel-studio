/* MapReel Studio — Finalized Map Reel Journal Engine (100% Client-Side)
 * Matches locked map-reel-journal design:
 * - Multi-zoom Esri World_Imagery + exaggerated Elevation/World_Hillshade ("ubad khabad terrain")
 *   + Reference/World_Transportation highways + gap-free z4 base + 64px soft feather masks
 * - Moody dark olive-charcoal satellite color grade (34% luma desat, gamma 1.18, RGB 0.60/0.58/0.50)
 * - Strictly chronological one-by-one full-zoom follow-cam (Gaussian-smoothed log-span dolly)
 * - Borderless shadowed labels, zero pulsing round circles, tangent-aligned car/plane icons + glow
 * - Top-left Travel Journal header, top-right glass car/plane toggle pill, bottom odometer + timeline bar
 */
(function (global) {
  'use strict';

  const W = 1080, H = 1920, FPS = 24;
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  const clamp = (v, lo, hi) => (v < lo ? lo : (v > hi ? hi : v));
  const clamp01 = u => clamp(u, 0, 1);
  const lerp = (a, b, u) => a + (b - a) * u;
  const easeIO = u => {
    u = clamp01(u);
    return u * u * u * (u * (u * 6 - 15) + 10);
  };

  function havKm(a, b) {
    const r = 6371.0;
    const p1 = a[0] * Math.PI / 180, p2 = b[0] * Math.PI / 180;
    const dp = (b[0] - a[0]) * Math.PI / 180;
    const dl = (b[1] - a[1]) * Math.PI / 180;
    const x = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(Math.min(1, x)));
  }

  function llToM(lat, lon) {
    const la = clamp(lat, -85, 85);
    const mx = (lon + 180) / 360;
    const lr = la * Math.PI / 180;
    const my = (1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) * 0.5;
    return [mx, my];
  }

  function ll2tile(lat, lon, z) {
    const n = 1 << z;
    const x = clamp(Math.floor((lon + 180) / 360 * n), 0, n - 1);
    const lr = clamp(lat, -85, 85) * Math.PI / 180;
    const y = clamp(Math.floor((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) * 0.5 * n), 0, n - 1);
    return [x, y];
  }

  function fmtShortDate(iso) {
    if (!iso || iso.length < 10) return '';
    const m = parseInt(iso.slice(5, 7), 10);
    const d = parseInt(iso.slice(8, 10), 10);
    if (!m || m < 1 || m > 12 || !d) return '';
    return `${MONTHS[m - 1]} ${String(d).padStart(2, '0')}`;
  }

  function parseLatLng(val) {
    if (typeof val === 'string') {
      const parts = val.trim().replace(/^geo:/i, '').split(';')[0].replace(/°/g, '').split(',');
      if (parts.length === 2) {
        const la = parseFloat(parts[0].trim()), lo = parseFloat(parts[1].trim());
        if (Number.isFinite(la) && Number.isFinite(lo)) return [la, lo];
      }
    } else if (val && typeof val === 'object') {
      if (typeof val.latLng === 'string') return parseLatLng(val.latLng);
      if ('latitudeE7' in val && 'longitudeE7' in val) {
        return [val.latitudeE7 / 1e7, val.longitudeE7 / 1e7];
      }
      if ('lat' in val && 'lng' in val) {
        return [Number(val.lat), Number(val.lng)];
      }
    }
    return null;
  }

  function validCoord(ll) {
    if (!ll) return false;
    const [la, lo] = ll;
    return la >= -80 && la <= 80 && lo >= -180 && lo <= 180 && !(Math.abs(la) < 0.5 && Math.abs(lo) < 0.5);
  }

  function modeFromType(tp) {
    if (tp.includes('FLY')) return 'flight';
    if (tp.includes('TRAIN') || tp.includes('RAIL') || tp.includes('SUBWAY')) return 'train';
    if (tp.includes('MOTOR') || tp.includes('BIKE') || tp.includes('CYCL')) return 'bike';
    return 'car';
  }

  function titleCase(s) {
    if (/^\d/.test(String(s || ''))) return String(s || '');
    return String(s || '').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
  }

  async function reverseCity(lat, lon) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5000);
      const r = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&localityLanguage=en`,
        { signal: ctrl.signal }
      );
      clearTimeout(t);
      if (r.ok) {
        const d = await r.json();
        const name = d.city || d.locality || d.principalSubdivision;
        if (name) return String(name).toUpperCase().slice(0, 16);
      }
    } catch (_) {}
    return `${lat.toFixed(1)}N,${lon.toFixed(1)}E`;
  }

  async function hashText(text) {
    try {
      if (global.crypto && global.crypto.subtle) {
        const buf = new TextEncoder().encode(text);
        const dig = await global.crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(dig)).map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (_) {}
    // Fallback FNV-1a double-hash if SubtleCrypto is unavailable
    let h1 = 0x811c9dc5, h2 = 0x1000193;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + text.length.toString(16).padStart(8, '0');
  }

  async function parseTimeline(file, onStatus) {
    if (onStatus) onStatus('Reading Timeline JSON locally (never uploaded)...');
    const text = await file.text();
    const fileHash = await hashText(text);
    const data = JSON.parse(text);

    let totalKm = 0, tripsGe10 = 0, flights = 0, trains = 0, bikeKm = 0, carKm = 0, glitches = 0;
    const visitEvents = []; // { lat, lon, day }
    const activities = [];  // { day, mode, km, c1, c2 }
    const pathsAll = [];
    let dateMin = '', dateMax = '';
    const trackDate = d => {
      if (!d) return;
      if (!dateMin || d < dateMin) dateMin = d;
      if (!dateMax || d > dateMax) dateMax = d;
    };

    const segs = Array.isArray(data)
      ? data
      : (data && Array.isArray(data.semanticSegments) ? data.semanticSegments : null);

    if (segs) {
      for (const s of segs) {
        if (!s || typeof s !== 'object') continue;
        const day = typeof s.startTime === 'string' && s.startTime.length >= 10 ? s.startTime.slice(0, 10) : '';
        trackDate(day);
        if (s.visit) {
          try {
            const ll = parseLatLng(s.visit.topCandidate.placeLocation);
            if (validCoord(ll)) visitEvents.push({ lat: ll[0], lon: ll[1], day });
          } catch (_) {}
        } else if (s.activity) {
          const a = s.activity;
          const tp = String((a.topCandidate && a.topCandidate.type) || '').toUpperCase();
          const dm = Number(a.distanceMeters || 0);
          const c1 = parseLatLng(a.start);
          const c2 = parseLatLng(a.end);
          if (!validCoord(c1) || !validCoord(c2) || dm / 1000 > 18000) {
            glitches++;
            continue;
          }
          const km = dm / 1000;
          totalKm += km;
          if (km >= 10) tripsGe10++;
          const mode = modeFromType(tp);
          if (mode === 'flight') flights++;
          else if (mode === 'train') trains++;
          if (mode === 'bike') bikeKm += km;
          else if (mode === 'car') carKm += km;
          if (km >= 5) activities.push({ day, mode, km, c1, c2 });
        } else if (Array.isArray(s.timelinePath)) {
          const pts = [];
          for (const pt of s.timelinePath) {
            const ll = parseLatLng(pt && pt.point);
            if (validCoord(ll)) pts.push([Math.round(ll[0] * 1e5) / 1e5, Math.round(ll[1] * 1e5) / 1e5]);
          }
          if (pts.length >= 2) pathsAll.push([day, pts]);
        }
      }
    } else if (data && Array.isArray(data.timelineObjects)) {
      for (const obj of data.timelineObjects) {
        if (obj.placeVisit) {
          const ll = parseLatLng(obj.placeVisit.location);
          const day = String(obj.placeVisit.duration?.startTimestamp || '').slice(0, 10);
          trackDate(day);
          if (validCoord(ll)) visitEvents.push({ lat: ll[0], lon: ll[1], day });
        } else if (obj.activitySegment) {
          const seg = obj.activitySegment;
          const tp = String(seg.activityType || '').toUpperCase();
          const dm = Number(seg.distance || 0);
          const day = String(seg.duration?.startTimestamp || '').slice(0, 10);
          trackDate(day);
          const c1 = parseLatLng(seg.startLocation);
          const c2 = parseLatLng(seg.endLocation);
          if (!validCoord(c1) || !validCoord(c2) || dm / 1000 > 18000) {
            glitches++;
            continue;
          }
          const km = dm / 1000;
          totalKm += km;
          if (km >= 10) tripsGe10++;
          const mode = modeFromType(tp);
          if (mode === 'flight') flights++;
          else if (mode === 'train') trains++;
          if (mode === 'bike') bikeKm += km;
          else if (mode === 'car') carKm += km;
          if (km >= 5) activities.push({ day, mode, km, c1, c2 });
          pathsAll.push([day, [c1, c2]]);
        }
      }
    } else {
      throw new Error('Unsupported JSON format. Export Google Maps Timeline JSON (semanticSegments).');
    }

    if (!visitEvents.length && !pathsAll.length && !activities.length) {
      throw new Error('No valid GPS visits or paths found in Timeline JSON.');
    }

    // Seed visits from paths/activities if visit events are sparse
    const allPts = visitEvents.length
      ? visitEvents
      : pathsAll.slice(0, 500).map(p => ({ lat: p[1][0][0], lon: p[1][0][1], day: p[0] }));

    // Cluster into up to 18 distinct hubs (~12 km radius so local towns stay distinct!)
    const grid = new Map();
    for (const v of allPts) {
      const k = `${(Math.round(v.lat * 20) / 20).toFixed(2)},${(Math.round(v.lon * 20) / 20).toFixed(2)}`;
      grid.set(k, (grid.get(k) || 0) + 1);
    }
    const sortedGrid = [...grid.entries()].sort((a, b) => b[1] - a[1]);
    const hubsRaw = [];
    for (const [k, cnt] of sortedGrid) {
      const [la, lo] = k.split(',').map(Number);
      let merged = false;
      for (const h of hubsRaw) {
        if (havKm([la, lo], [h.lat, h.lon]) <= 12) {
          h.count += cnt;
          merged = true;
          break;
        }
      }
      if (!merged) hubsRaw.push({ lat: la, lon: lo, count: cnt });
      if (hubsRaw.length >= 36) break;
    }
    hubsRaw.sort((a, b) => b.count - a.count);
    const topHubs = hubsRaw.slice(0, 18);

    const nearestHubIdx = (lat, lon) => {
      let best = 0, bd = Infinity;
      for (let i = 0; i < topHubs.length; i++) {
        const d = havKm([lat, lon], [topHubs[i].lat, topHubs[i].lon]);
        if (d < bd) { bd = d; best = i; }
      }
      return { idx: best, dist: bd };
    };

    if (onStatus) onStatus('Naming your cities...');
    const usedNames = new Set();
    await Promise.all(topHubs.map(async (h, i) => {
      let name = await reverseCity(h.lat, h.lon);
      if (usedNames.has(name)) name = `${name.slice(0, 12)} ${i + 1}`;
      usedNames.add(name);
      h.name = name;
    }));

    const home = topHubs[0];
    // Build TRUE chronological leg sequence from activities (or visits fallback)
    const rawLegs = [];
    const pushLeg = (fromIdx, toIdx, mode, km, day) => {
      if (fromIdx === toIdx) return;
      const fromH = topHubs[fromIdx], toH = topHubs[toIdx];
      const gc = havKm([fromH.lat, fromH.lon], [toH.lat, toH.lon]);
      if (gc < 2.5) return;
      const isFlight = mode === 'flight' || gc > 650;
      const effMode = isFlight ? 'flight' : (mode === 'train' ? 'train' : 'car');
      const effKm = km >= gc * 0.6 ? km : gc * (isFlight ? 1.03 : 1.24);
      // Avoid duplicate immediate ping-pong collapse? Keep real round trips, just collapse identical consecutive edges only if exact duplicate of same direction
      const prev = rawLegs[rawLegs.length - 1];
      if (prev && prev.from === fromH.name && prev.to === toH.name) return;
      rawLegs.push({
        from: fromH.name,
        to: toH.name,
        mode: effMode,
        km: Math.round(effKm * 10) / 10,
        intl: gc > 1400,
        date: fmtShortDate(day),
      });
    };

    if (activities.length >= 2) {
      let lastIdx = -1;
      for (const a of activities) {
        const s = nearestHubIdx(a.c1[0], a.c1[1]);
        const e = nearestHubIdx(a.c2[0], a.c2[1]);
        if (s.dist > 140 || e.dist > 140) continue;
        if (lastIdx >= 0 && lastIdx !== s.idx) {
          const bridgeKm = havKm([topHubs[lastIdx].lat, topHubs[lastIdx].lon], [topHubs[s.idx].lat, topHubs[s.idx].lon]);
          if (bridgeKm >= 12) pushLeg(lastIdx, s.idx, bridgeKm > 650 ? 'flight' : 'car', bridgeKm * 1.18, a.day);
        }
        pushLeg(s.idx, e.idx, a.mode, a.km, a.day);
        lastIdx = e.idx;
        if (rawLegs.length >= 160) break;
      }
    }

    if (rawLegs.length < 2 && visitEvents.length >= 2) {
      let prevIdx = nearestHubIdx(visitEvents[0].lat, visitEvents[0].lon).idx;
      for (let i = 1; i < visitEvents.length; i++) {
        const cur = nearestHubIdx(visitEvents[i].lat, visitEvents[i].lon);
        if (cur.idx !== prevIdx && cur.dist <= 140) {
          const gc = havKm([topHubs[prevIdx].lat, topHubs[prevIdx].lon], [topHubs[cur.idx].lat, topHubs[cur.idx].lon]);
          pushLeg(prevIdx, cur.idx, gc > 650 ? 'flight' : 'car', gc * (gc > 650 ? 1.03 : 1.24), visitEvents[i].day);
          prevIdx = cur.idx;
          if (rawLegs.length >= 120) break;
        }
      }
    }

    // Fallback: ensure every top hub is visited once out-and-back from home
    if (rawLegs.length < 1 && topHubs.length >= 2) {
      for (let i = 1; i < Math.min(8, topHubs.length); i++) {
        const gc = havKm([home.lat, home.lon], [topHubs[i].lat, topHubs[i].lon]);
        const mode = gc > 650 ? 'flight' : 'car';
        pushLeg(0, i, mode, gc * (mode === 'flight' ? 1.03 : 1.24), '');
        pushLeg(i, 0, mode, gc * (mode === 'flight' ? 1.03 : 1.24), '');
      }
    }

    // Cap to at most 96 crisp legs while preserving first occurrences of unique cities
    let legs = rawLegs;
    if (legs.length > 96) {
      const keep = new Set();
      const seen = new Set();
      for (let i = 0; i < legs.length; i++) {
        if (!seen.has(legs[i].to)) { seen.add(legs[i].to); keep.add(i); }
      }
      const step = legs.length / 72;
      for (let i = 0; i < 72; i++) keep.add(Math.min(legs.length - 1, Math.floor(i * step)));
      legs = [...keep].sort((a, b) => a - b).map(i => legs[i]);
    }

    // Compute per-hub mode & visit counts
    for (let i = 0; i < topHubs.length; i++) {
      topHubs[i].mode = i === 0 ? 'home' : 'car';
    }
    for (const lg of legs) {
      const th = topHubs.find(h => h.name === lg.to);
      if (th && lg.mode === 'flight') th.mode = 'flight';
      else if (th && th.mode === 'car' && lg.mode === 'train') th.mode = 'train';
    }

    // Fine local street edges sorted chronologically for live line-by-line close-up trace!
    let hEdges = [];
    for (const [day, pts] of pathsAll) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const dLat = Math.abs(a[0] - b[0]), dLon = Math.abs(a[1] - b[1]);
        if (dLat + dLon <= 0.00008 || dLat > 0.065 || dLon > 0.065) continue;
        if (Math.abs(a[0] - home.lat) <= 0.14 && Math.abs(a[1] - home.lon) <= 0.16 &&
            Math.abs(b[0] - home.lat) <= 0.14 && Math.abs(b[1] - home.lon) <= 0.16) {
          hEdges.push([day || '2026-01-01', a[0], a[1], b[0], b[1]]);
        }
      }
    }
    if (hEdges.length > 4500) {
      const step = hEdges.length / 4500;
      const slim = [];
      for (let i = 0; i < 4500; i++) slim.push(hEdges[Math.floor(i * step)]);
      hEdges = slim;
    }
    // Robust 5%-95% quantile bounding box for ultra-tight local camera framing
    let homeBounds = [home.lat - 0.06, home.lat + 0.06, home.lon - 0.07, home.lon + 0.07];
    if (hEdges.length >= 15) {
      const hla = hEdges.map(e => e[1]).sort((a, b) => a - b);
      const hlo = hEdges.map(e => e[2]).sort((a, b) => a - b);
      const q = (arr, f) => arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * f)))];
      homeBounds = [q(hla, 0.05), q(hla, 0.95), q(hlo, 0.05), q(hlo, 0.95)];
    }

    const activeHubNames = new Set(legs.length ? legs.flatMap(l => [l.from, l.to]) : [home.name]);
    const activeHubs = topHubs.filter(h => activeHubNames.has(h.name));
    if (!activeHubs.length) activeHubs.push(home);
    const lats = activeHubs.map(h => h.lat);
    const lons = activeHubs.map(h => h.lon);
    const year = dateMin ? dateMin.slice(0, 4) : '2026';
    const second = topHubs[1] || home;

    return {
      file_hash: fileHash,
      stats: {
        year,
        date_start: dateMin,
        date_end: dateMax,
        total_km: Math.round(totalKm || legs.reduce((s, l) => s + l.km, 0)),
        pct_earth: Math.max(1, Math.round((totalKm || legs.reduce((s, l) => s + l.km, 0)) / 40075 * 100)),
        trips: tripsGe10 || legs.length,
        flights: flights || legs.filter(l => l.mode === 'flight').length,
        trains,
        bike_km: Math.round(bikeKm),
        car_km: Math.round(carKm),
        total_visits: visitEvents.length,
        glitches_removed: glitches,
        home_name: home.name,
        home_visits: home.count,
        top_cities: activeHubs.slice(0, 8).map(h => ({ name: h.name, lat: h.lat, lon: h.lon, visits: h.count, mode: h.mode })),
        bounds: [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)],
        default_punchline: `...and yes, ${second.count} of those were ${titleCase(second.name)}`,
      },
      hubs: activeHubs,
      legs,
      home_edges: hEdges,
      home_bounds: homeBounds,
      web_edges: [],
    };
  }

  function loadImageCORS(url) {
    return new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = setTimeout(() => resolve(null), 9000);
      img.onload = () => { clearTimeout(timer); resolve(img); };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = url;
    });
  }

  function loadLocalIcon(url) {
    return new Promise(resolve => {
      const img = new Image();
      const timer = setTimeout(() => resolve(null), 4000);
      img.onload = () => { clearTimeout(timer); resolve(img); };
      img.onerror = () => { clearTimeout(timer); resolve(null); };
      img.src = url;
    });
  }

  async function fetchTileGrid(layerUrl, z, x0, y0, x1, y1, fillColor, onProgress) {
    const coords = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) coords.push([x, y]);
    }
    const mw = (x1 - x0 + 1) * 256, mh = (y1 - y0 + 1) * 256;
    const c = document.createElement('canvas');
    c.width = mw; c.height = mh;
    const ctx = c.getContext('2d');
    if (fillColor) {
      ctx.fillStyle = fillColor;
      ctx.fillRect(0, 0, mw, mh);
    }
    let done = 0;
    const queue = coords.slice();
    await Promise.all(Array.from({ length: Math.min(12, queue.length) }, async () => {
      while (queue.length) {
        const [x, y] = queue.shift();
        const url = layerUrl.replace('{z}', z).replace('{y}', y).replace('{x}', x);
        const img = await loadImageCORS(url);
        if (img) ctx.drawImage(img, (x - x0) * 256, (y - y0) * 256, 256, 256);
        done++;
        if (onProgress) onProgress(done / coords.length);
      }
    }));
    return c;
  }

  /**
   * Build a single terrain patch baking:
   *  World_Imagery + exaggerated Elevation/World_Hillshade ("ubad khabad")
   *  + optional Reference/World_Transportation highways
   *  + exact moody dark olive-charcoal journal color grade
   *  + optional 64px soft alpha feather mask on edges (zero tile seams!)
   */
  async function buildTerrainPatch(latMin, latMax, lonMin, lonMax, z, opts, onProgress) {
    const maxTiles = (opts && opts.maxTiles) || 49;
    let [x0, y0] = ll2tile(latMax, lonMin, z);
    let [x1, y1] = ll2tile(latMin, lonMax, z);
    while ((x1 - x0 + 1) * (y1 - y0 + 1) > maxTiles && z > 3) {
      z--;
      [x0, y0] = ll2tile(latMax, lonMin, z);
      [x1, y1] = ll2tile(latMin, lonMax, z);
    }
    const useRoads = Boolean(opts && opts.useRoads && z >= 7);
    const reliefPow = (opts && opts.reliefPow) || 2.2;
    const featherPx = (opts && opts.featherPx) || 0;

    const imgUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
    const hillUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}';
    const rdUrl = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}';

    const [satC, hillC, rdC] = await Promise.all([
      fetchTileGrid(imgUrl, z, x0, y0, x1, y1, '#081222', onProgress),
      fetchTileGrid(hillUrl, z, x0, y0, x1, y1, 'rgb(182,182,182)'),
      useRoads ? fetchTileGrid(rdUrl, z, x0, y0, x1, y1, null) : Promise.resolve(null),
    ]);

    const mw = satC.width, mh = satC.height;
    const sCtx = satC.getContext('2d');
    const hCtx = hillC.getContext('2d');
    try {
      const sData = sCtx.getImageData(0, 0, mw, mh);
      const hData = hCtx.getImageData(0, 0, mw, mh);
      const rData = rdC ? rdC.getContext('2d').getImageData(0, 0, mw, mh) : null;
      const sd = sData.data, hd = hData.data, rd = rData ? rData.data : null;

      for (let i = 0; i < sd.length; i += 4) {
        const h = hd[i];
        const hn = clamp(h / 182, 0.25, 1.55);
        const mult = 0.28 + 0.72 * Math.pow(hn, reliefPow);
        const ridge = Math.max(0, (h - 196) / 59) * 26;

        let r = clamp(sd[i] * mult + ridge, 0, 255);
        let g = clamp(sd[i + 1] * mult + ridge, 0, 255);
        let b = clamp(sd[i + 2] * mult + ridge, 0, 255);

        // Mild saturation lift before road composite (matches build_terrain_maps.py)
        const lm = 0.299 * r + 0.587 * g + 0.114 * b;
        r = clamp(lm + (r - lm) * 1.16, 0, 255);
        g = clamp(lm + (g - lm) * 1.16, 0, 255);
        b = clamp(lm + (b - lm) * 1.16, 0, 255);

        // Blend real highways subtly underneath routes
        if (rd && rd[i + 3] > 0) {
          const ra = (rd[i + 3] / 255) * 0.52;
          r = r * (1 - ra) + rd[i] * ra;
          g = g * (1 - ra) + rd[i + 1] * ra;
          b = b * (1 - ra) + rd[i + 2] * ra;
        }

        // Exact locked moody dark olive-charcoal Travel Journal color grade!
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        r = lum * 0.34 + r * 0.66;
        g = lum * 0.34 + g * 0.66;
        b = lum * 0.34 + b * 0.66;

        r = Math.pow(clamp(r / 255, 0, 1), 1.18) * 255 * 0.60;
        g = Math.pow(clamp(g / 255, 0, 1), 1.18) * 255 * 0.58;
        b = Math.pow(clamp(b / 255, 0, 1), 1.18) * 255 * 0.50;

        sd[i] = clamp(r, 0, 255);
        sd[i + 1] = clamp(g, 0, 255);
        sd[i + 2] = clamp(b, 0, 255);
        sd[i + 3] = 255;
      }

      // Apply soft edge feather mask so overlay boundaries vanish completely!
      if (featherPx > 1) {
        const px = Math.min(featherPx, Math.floor(mw / 6));
        const py = Math.min(featherPx, Math.floor(mh / 6));
        for (let y = 0; y < mh; y++) {
          const fy = y < py ? y / py : (y >= mh - py ? (mh - 1 - y) / py : 1);
          const rowOff = y * mw * 4;
          for (let x = 0; x < mw; x++) {
            const fx = x < px ? x / px : (x >= mw - px ? (mw - 1 - x) / px : 1);
            sd[rowOff + x * 4 + 3] = Math.round(fx * fy * 255);
          }
        }
      }
      sCtx.putImageData(sData, 0, 0);
    } catch (_) {
      // Fallback if pixel read unavailable in restricted env
      sCtx.fillStyle = 'rgba(10, 14, 12, 0.38)';
      sCtx.fillRect(0, 0, mw, mh);
    }

    const n = 1 << z;
    return {
      z,
      canvas: satC,
      w: mw,
      h: mh,
      mx0: x0 / n,
      my0: y0 / n,
      mx1: (x1 + 1) / n,
      my1: (y1 + 1) / n,
    };
  }

  let bordersLinesCache = null;
  async function loadBorderLines() {
    if (bordersLinesCache) return bordersLinesCache;
    try {
      const r = await fetch('/assets/countries-50m.json');
      if (!r.ok) return [];
      const tj = await r.json();
      const [sx, sy] = tj.transform.scale;
      const [tx, ty] = tj.transform.translate;
      const lines = [];
      for (const arc of tj.arcs) {
        let ax = 0, ay = 0;
        const pts = [];
        for (const [dx, dy] of arc) {
          ax += dx; ay += dy;
          const lon = ax * sx + tx, lat = ay * sy + ty;
          if (lat >= -75 && lat <= 80) pts.push(llToM(lat, lon));
        }
        if (pts.length >= 2) lines.push(pts);
      }
      bordersLinesCache = lines;
      return lines;
    } catch (_) {
      return [];
    }
  }

  function makeVignetteCanvas() {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const top = ctx.createLinearGradient(0, 0, 0, H * 0.25);
    top.addColorStop(0, 'rgba(4, 8, 12, 0.65)');
    top.addColorStop(1, 'rgba(4, 8, 12, 0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, W, H * 0.25);

    const bot = ctx.createLinearGradient(0, H * 0.70, 0, H);
    bot.addColorStop(0, 'rgba(4, 8, 12, 0)');
    bot.addColorStop(1, 'rgba(4, 8, 12, 0.78)');
    ctx.fillStyle = bot;
    ctx.fillRect(0, H * 0.70, W, H * 0.30);
    return c;
  }

  function makeRadialGlow(size, rgb, peakAlpha) {
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const r = size * 0.5;
    const g = ctx.createRadialGradient(r, r, 0, r, r, r);
    g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${peakAlpha})`);
    g.addColorStop(0.55, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(peakAlpha * 0.35).toFixed(3)})`);
    g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return c;
  }

  function drawVectorCar(ctx, size) {
    const s = size / 100;
    ctx.save(); ctx.scale(s, s); ctx.rotate(Math.PI * 0.5);
    ctx.fillStyle = '#f8f9fb';
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(-22, -40, 44, 80, 14) : ctx.rect(-22, -40, 44, 80);
    ctx.fill();
    ctx.fillStyle = '#182433';
    ctx.beginPath(); ctx.rect(-16, -20, 32, 16); ctx.rect(-15, 10, 30, 12); ctx.fill();
    ctx.fillStyle = '#ffe58f';
    ctx.fillRect(-16, -40, 8, 4); ctx.fillRect(8, -40, 8, 4);
    ctx.restore();
  }

  function drawVectorPlane(ctx, size) {
    const s = size / 100;
    ctx.save(); ctx.scale(s, s); ctx.rotate(Math.PI * 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, -46); ctx.lineTo(8, -14); ctx.lineTo(44, 10); ctx.lineTo(44, 20);
    ctx.lineTo(8, 6); ctx.lineTo(6, 30); ctx.lineTo(20, 42); ctx.lineTo(20, 48);
    ctx.lineTo(0, 40); ctx.lineTo(-20, 48); ctx.lineTo(-20, 42); ctx.lineTo(-6, 30);
    ctx.lineTo(-8, 6); ctx.lineTo(-44, 20); ctx.lineTo(-44, 10); ctx.lineTo(-8, -14);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  function drawShadowedText(ctx, x, y, text, font, fill, align, alpha) {
    if (alpha !== undefined && alpha <= 0.03) return;
    ctx.save();
    ctx.globalAlpha = alpha === undefined ? 1 : clamp01(alpha);
    ctx.font = font;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'middle';
    const sh = [[0, 2], [1, 1], [-1, 1], [0, -1]];
    ctx.fillStyle = 'rgba(4, 6, 10, 0.85)';
    for (const [dx, dy] of sh) ctx.fillText(text, x + dx, y + dy);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  function drawRoundedRect(ctx, x, y, w, h, rad) {
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  // Offline Web Audio synthesizer (matches punjabi_fast 140 BPM & cinematic pulse)
  async function renderAudioBuffer(duration, style) {
    if (style === 'none') return null;
    const AudioCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AudioCtx) return null;
    const sr = 24000;
    const dur = clamp(duration, 10, 65);
    const n = Math.floor(sr * dur);
    const octx = new AudioCtx(2, n, sr);
    const master = octx.createGain();
    master.gain.setValueAtTime(0.85, 0);
    master.gain.linearRampToValueAtTime(0.0, dur);
    master.connect(octx.destination);
    const noteHz = m => 440 * (2 ** ((m - 69) / 12));

    if (style === 'cinematic') {
      const chords = [[50, 57, 62, 66], [48, 55, 60, 64], [46, 53, 58, 62], [45, 52, 57, 61]];
      const bar = 2.0;
      for (let b = 0; b * bar < dur; b++) {
        const t0 = b * bar, ch = chords[b % chords.length];
        for (const m of ch) {
          const osc = octx.createOscillator(), g = octx.createGain();
          osc.type = 'sine'; osc.frequency.value = noteHz(m);
          g.gain.setValueAtTime(0.001, t0);
          g.gain.linearRampToValueAtTime(0.08, t0 + bar * 0.45);
          g.gain.linearRampToValueAtTime(0.001, t0 + bar);
          osc.connect(g).connect(master); osc.start(t0); osc.stop(t0 + bar);
        }
        for (let k = 0; k < 8; k++) {
          const tk = t0 + k * (bar / 8); if (tk >= dur) break;
          const osc = octx.createOscillator(), g = octx.createGain();
          osc.type = 'triangle'; osc.frequency.value = noteHz(ch[k % ch.length] + 12);
          g.gain.setValueAtTime(0.11, tk); g.gain.exponentialRampToValueAtTime(0.001, tk + 0.24);
          osc.connect(g).connect(master); osc.start(tk); osc.stop(tk + 0.25);
        }
        for (const k of [0, 2]) {
          const tk = t0 + k * 0.5; if (tk >= dur) break;
          const osc = octx.createOscillator(), g = octx.createGain();
          osc.frequency.setValueAtTime(140, tk); osc.frequency.exponentialRampToValueAtTime(48, tk + 0.14);
          g.gain.setValueAtTime(0.32, tk); g.gain.exponentialRampToValueAtTime(0.001, tk + 0.28);
          osc.connect(g).connect(master); osc.start(tk); osc.stop(tk + 0.3);
        }
      }
    } else {
      const bpm = 140, beat = 60 / bpm, step = beat / 4;
      const sw = st => st * step + (st % 2 === 1 ? step * 0.14 : 0);
      const riffA = [[0,62],[1,62],[2,66],[3,67],[4,69],[6,67],[7,66],[8,62],[10,69],[11,70],[12,69],[13,67],[14,66],[15,64]];
      const riffB = [[0,74],[2,72],[3,70],[4,69],[6,70],[7,69],[8,67],[10,66],[11,67],[12,69],[14,66],[15,62]];
      const kick = (t, acc) => {
        if (t >= dur) return;
        const osc = octx.createOscillator(), g = octx.createGain();
        osc.frequency.setValueAtTime(165, t); osc.frequency.exponentialRampToValueAtTime(52, t + 0.12);
        g.gain.setValueAtTime(0.45 * acc, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(g).connect(master); osc.start(t); osc.stop(t + 0.26);
      };
      const tilli = (t, acc, pitch) => {
        if (t >= dur) return;
        const osc = octx.createOscillator(), g = octx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(640 * pitch, t); osc.frequency.exponentialRampToValueAtTime(380 * pitch, t + 0.05);
        g.gain.setValueAtTime(0.18 * acc, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
        osc.connect(g).connect(master); osc.start(t); osc.stop(t + 0.1);
      };
      const tumbi = (t, midi, gAmt) => {
        if (t >= dur) return;
        const osc = octx.createOscillator(), g = octx.createGain(), filt = octx.createBiquadFilter();
        osc.type = 'sawtooth'; filt.type = 'lowpass'; filt.frequency.value = 1800;
        osc.frequency.value = noteHz(midi);
        g.gain.setValueAtTime(gAmt, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
        osc.connect(filt).connect(g).connect(master); osc.start(t); osc.stop(t + 0.19);
      };
      const bars = Math.ceil(dur / (beat * 4));
      for (let bar = 0; bar < bars; bar++) {
        const bt = bar * beat * 4; if (bt >= dur - 0.5) break;
        const hi = bar >= 2;
        if (bar === 1 || bar === Math.max(3, bars - 6)) {
          [0,2,4,6,8,9,10,11,12,13,14,15].forEach((st, k) => tilli(bt + st * step, 0.4 + 0.6 * (k / 12), 0.9 + 0.3 * (k / 12)));
        } else if (hi) {
          [[0,1],[6,0.72],[8,0.92],[11,0.62],[14,0.78]].forEach(([st, acc]) => kick(bt + sw(st), acc));
          [[0,0.6,0.88],[2,0.5,1.18],[3,0.8,1],[4,0.65,1.18],[6,0.7,1],[8,0.6,0.88],[10,0.55,1.18],[11,0.82,1],[12,0.65,1.18],[15,0.72,1]]
            .forEach(([st, acc, p]) => tilli(bt + sw(st), acc, p));
        } else {
          kick(bt, 0.6); kick(bt + 8 * step, 0.55);
        }
        const riff = hi ? (bar % 4 === 0 || bar % 4 === 2 ? riffA : riffB) : riffA.slice(0, 7);
        for (const [st, m] of riff) tumbi(bt + sw(st), m, hi ? 0.13 : 0.09);
      }
      kick(Math.max(0, dur - 1.1), 1.1);
    }
    return await octx.startRendering();
  }

  function buildLegPath(aLL, bLL, mode) {
    const [amx, amy] = llToM(aLL[0], aLL[1]);
    const [bmx, bmy] = llToM(bLL[0], bLL[1]);
    const dx = bmx - amx, dy = bmy - amy;
    const dist = Math.hypot(dx, dy);
    const n = mode === 'flight' ? 36 : 16;
    const bend = mode === 'flight' ? 0.13 : 0.045;
    const nx = dist > 1e-8 ? -dy / dist : 0;
    const ny = dist > 1e-8 ? dx / dist : 0;
    const pts = [];
    for (let k = 0; k <= n; k++) {
      const u = k / n;
      const arc = Math.sin(Math.PI * u) * bend * dist;
      pts.push([amx + dx * u + nx * arc, amy + dy * u + ny * arc]);
    }
    return pts;
  }

  class MapReelEngine {
    constructor(canvas, parsed, options) {
      this.canvas = canvas;
      this.canvas.width = W;
      this.canvas.height = H;
      this.ctx = canvas.getContext('2d');
      this.parsed = parsed;
      this.dur = clamp(Number((options && options.duration) || 45), 15, 65);
      this.music = (options && options.music) || 'cinematic';
      this.punchline = ((options && options.punchline) || parsed.stats.default_punchline || '').replace(/→/g, 'TO');
      this.headerTag = String((options && options.headerTag) || 'TRAVEL JOURNAL').trim().toUpperCase().slice(0, 26) || 'TRAVEL JOURNAL';
      this.totalF = Math.floor(FPS * this.dur);
      this.introEnd = Math.min(2.0, this.dur * 0.06);
      this.finaleStart = Math.max(this.introEnd + 4.0, this.dur - Math.min(5.0, this.dur * 0.13));
      this.homeEdges = Array.isArray(parsed.home_edges) ? parsed.home_edges : [];
      this.hasLocal = this.homeEdges.length >= 15;
      this.homeBounds = Array.isArray(parsed.home_bounds) && parsed.home_bounds.length === 4
        ? parsed.home_bounds
        : null;
      this.vig = makeVignetteCanvas();
      this.glowCar = makeRadialGlow(148, [255, 168, 52], 0.72);
      this.glowAir = makeRadialGlow(164, [56, 215, 255], 0.65);
      this.carImg = null;
      this.planeImg = null;
      this.patches = [];
      this.borders = [];
      this.rafId = null;
      this.audioBuf = null;

      // Map city name -> [lat, lon]
      this.coords = {};
      for (const h of parsed.hubs) this.coords[h.name] = [h.lat, h.lon];
      const allLegs = Array.isArray(parsed.legs) ? parsed.legs.filter(l => this.coords[l.from] && this.coords[l.to]) : [];
      // Pace-safe smart compression: prevent 20,000+ km timelines from flashing by too fast!
      // Keeps every unique city first visit + key flights while capping visual legs to match duration (~1.2–2.2s/leg).
      const maxPlayLegs = Math.max(10, Math.round(this.dur * 0.52)); // 30s->16, 45s->23, 60s->31
      if (allLegs.length > maxPlayLegs) {
        const keep = new Set();
        const seenDest = new Set();
        for (let i = 0; i < allLegs.length; i++) {
          if (!seenDest.has(allLegs[i].to)) { seenDest.add(allLegs[i].to); keep.add(i); }
        }
        // Prioritize international & long flights
        const flightIdxs = allLegs
          .map((l, i) => ({ i, km: l.km || 0, prio: l.intl ? 2 : (l.mode === 'flight' ? 1 : 0) }))
          .filter(x => x.prio > 0 && !keep.has(x.i))
          .sort((a, b) => b.prio - a.prio || b.km - a.km);
        for (const f of flightIdxs) {
          if (keep.size >= maxPlayLegs) break;
          keep.add(f.i);
        }
        // Fill remaining slots evenly across the year (keeps real chronological rhythm!)
        if (keep.size < maxPlayLegs) {
          const need = maxPlayLegs - keep.size;
          const step = allLegs.length / need;
          for (let k = 0; k < need; k++) {
            const idx = Math.min(allLegs.length - 1, Math.floor(k * step));
            keep.add(idx);
          }
        }
        // Never keep more than maxPlayLegs even if lots of unique cities (trim lowest-km non-flight repeats first)
        let keptArr = [...keep].sort((a, b) => a - b);
        if (keptArr.length > maxPlayLegs) {
          const scored = keptArr.map(i => ({ i, s: (allLegs[i].intl ? 1e6 : (allLegs[i].mode === 'flight' ? 1e5 : (allLegs[i].km || 0))) }));
          scored.sort((a, b) => b.s - a.s);
          keptArr = scored.slice(0, maxPlayLegs).map(x => x.i).sort((a, b) => a - b);
        }
        this.legs = keptArr.map(i => allLegs[i]);
      } else {
        this.legs = allLegs;
      }
      this.homeName = (parsed.hubs[0] && parsed.hubs[0].name) || parsed.stats.home_name || 'HOME';
      this.totalLegKm = this.legs.reduce((s, l) => s + (l.km || 0), 0);

      // Give a dedicated deep-zoom local street tracing chapter before intercity trips!
      const bodySpanT = Math.max(1, this.finaleStart - this.introEnd);
      if (this.hasLocal) {
        const localShare = this.legs.length >= 12 ? 0.18 : 0.28;
        this.localEnd = this.legs.length <= 1
          ? this.finaleStart
          : this.introEnd + bodySpanT * localShare;
      } else {
        this.localEnd = this.introEnd;
      }

      // Precompute Mercator local edges for crisp live tracing
      this.homeEdgesM = this.homeEdges.map(e => [e[0], ...llToM(e[1], e[2]), ...llToM(e[3], e[4])]);

      // Build leg paths & chronological schedule weighted toward flights & first visits
      this.legPaths = this.legs.map(l => buildLegPath(this.coords[l.from], this.coords[l.to], l.mode));
      const seenCities = new Set([this.homeName]);
      const weights = this.legs.map(l => {
        let w = l.mode === 'flight' ? 2.4 : 1.0;
        if (!seenCities.has(l.to)) { seenCities.add(l.to); w += 0.9; }
        if (l.intl) w += 1.0;
        return w;
      });
      const wSum = weights.reduce((s, v) => s + v, 0) || 1;
      const legSpanT = Math.max(0.5, this.finaleStart - this.localEnd);
      this.legWins = [];
      let curT = this.localEnd;
      for (let i = 0; i < this.legs.length; i++) {
        const dt = legSpanT * (weights[i] / wSum);
        this.legWins.push([curT, curT + dt]);
        curT += dt;
      }

      // Strict ONE-BY-ONE reveal timestamps
      this.firstVisit = {};
      this.firstVisit[this.homeName] = 0.0;
      for (let i = 0; i < this.legs.length; i++) {
        const dst = this.legs[i].to;
        const [t0, t1] = this.legWins[i];
        const arrT = t1 - 0.12 * (t1 - t0);
        if (!(dst in this.firstVisit)) this.firstVisit[dst] = arrT;
      }

      // Anchor hubs for finale (up to 7 well-spaced labels!)
      this.finaleHubs = this._pickFinaleHubs();

      // Precompute Gaussian-smoothed camera track in log(span) space
      this.smoothCam = this._buildSmoothCam();
    }

    _pickFinaleHubs() {
      const candidates = this.parsed.hubs.slice().sort((a, b) => (b.count || 0) - (a.count || 0));
      const chosen = [];
      const [la0, la1, lo0, lo1] = this.parsed.stats.bounds;
      const minSepKm = Math.max(60, havKm([la0, lo0], [la1, lo1]) * 0.13);
      for (const h of candidates) {
        if (chosen.length === 0) { chosen.push(h); continue; }
        const ok = chosen.every(c => havKm([c.lat, c.lon], [h.lat, h.lon]) >= minSepKm);
        if (ok) chosen.push(h);
        if (chosen.length >= 7) break;
      }
      if (chosen.length < 2 && candidates.length >= 2) chosen.push(candidates[1]);
      return chosen;
    }

    _rawCamTarget(t) {
      const [la0, la1, lo0, lo1] = this.parsed.stats.bounds;
      const midLat = (la0 + la1) * 0.5, midLon = (lo0 + lo1) * 0.5;
      const wideSpanLon = clamp(Math.max(lo1 - lo0, (la1 - la0) * 0.82) * 1.45, 0.22, 115.0);
      const hb = this.homeBounds;
      const hLatMid = hb ? (hb[0] + hb[1]) * 0.5 : (this.coords[this.homeName] ? this.coords[this.homeName][0] : midLat);
      const hLonMid = hb ? (hb[2] + hb[3]) * 0.5 : (this.coords[this.homeName] ? this.coords[this.homeName][1] : midLon);
      const hSpan = hb ? clamp(Math.max(hb[3] - hb[2], (hb[1] - hb[0]) * 0.72) * 1.35, 0.08, 0.30) : 0.16;

      if (t < this.introEnd) {
        const [mx, my] = llToM(hLatMid, hLonMid);
        const startSp = this.hasLocal ? clamp(hSpan * 0.68, 0.075, 0.14) : lerp(0.45, 0.62, easeIO(t / Math.max(0.5, this.introEnd)));
        return [mx, my, lerp(startSp, startSp * 1.15, easeIO(t / Math.max(0.5, this.introEnd)))];
      }
      if (this.hasLocal && t < this.localEnd) {
        const u = clamp01((t - this.introEnd) / Math.max(0.5, this.localEnd - this.introEnd));
        const idx = Math.min(this.homeEdgesM.length - 1, Math.floor(u * this.homeEdgesM.length));
        const e = this.homeEdgesM[idx];
        const [hmx, hmy] = llToM(hLatMid, hLonMid);
        // Smooth blend between live street tip & local city center so camera tracks smoothly!
        const cmx = lerp(e[3], hmx, 0.45);
        const cmy = lerp(e[4], hmy, 0.45);
        const sp = lerp(clamp(hSpan * 0.72, 0.075, 0.16), hSpan, easeIO(u));
        return [cmx, cmy, sp];
      }
      if (!this.legs.length || t >= this.finaleStart) {
        const [mx, my] = llToM(midLat, midLon);
        const u = easeIO((t - this.finaleStart) / Math.max(0.6, (this.dur - this.finaleStart) * 0.45));
        return [mx, my, lerp(wideSpanLon * 0.85, wideSpanLon, u)];
      }

      let idx = this.legs.length - 1;
      for (let i = 0; i < this.legWins.length; i++) {
        if (t <= this.legWins[i][1]) { idx = i; break; }
      }
      const [t0, t1] = this.legWins[idx];
      const rawU = (t - t0) / Math.max(1e-5, t1 - t0);
      // Travel smoothly during first 78% of each leg, pause gently on arrival during last 22%!
      const u = easeIO(rawU / 0.78);
      const pts = this.legPaths[idx];
      const fi = u * (pts.length - 1);
      const k0 = Math.min(pts.length - 2, Math.floor(fi));
      const fu = fi - k0;
      const pmx = lerp(pts[k0][0], pts[k0 + 1][0], fu);
      const pmy = lerp(pts[k0][1], pts[k0 + 1][1], fu);

      const leg = this.legs[idx];
      const a = this.coords[leg.from], b = this.coords[leg.to];
      const gc = havKm(a, b);
      let span;
      if (leg.mode === 'flight') {
        const base = clamp(gc / 260, 2.6, 12.0);
        const peak = clamp(gc / 115, 5.5, 28.0);
        span = base + (peak - base) * Math.sin(Math.PI * u);
      } else {
        // TRUE close-up local zoom! 10km drive -> ~0.22°, 50km -> ~0.85°, 150km -> ~2.4°
        span = clamp(gc / 55, 0.22, 2.8);
      }
      return [pmx, pmy, span];
    }

    _buildSmoothCam() {
      const raw = [];
      for (let f = 0; f < this.totalF; f++) raw.push(this._rawCamTarget(f / FPS));
      const kHalf = 18;
      const ker = [];
      let kSum = 0;
      for (let k = -kHalf; k <= kHalf; k++) {
        const v = Math.exp(-0.5 * (k / 7.5) ** 2);
        ker.push(v); kSum += v;
      }
      for (let k = 0; k < ker.length; k++) ker[k] /= kSum;

      const out = [];
      const introFrames = Math.min(Math.floor(this.introEnd * FPS), this.totalF);
      for (let f = 0; f < this.totalF; f++) {
        if (f < introFrames) { out.push(raw[f]); continue; }
        let sx = 0, sy = 0, sl = 0;
        for (let k = -kHalf; k <= kHalf; k++) {
          const rf = raw[clamp(f + k, 0, this.totalF - 1)];
          const w = ker[k + kHalf];
          sx += rf[0] * w;
          sy += rf[1] * w;
          sl += Math.log(rf[2]) * w;
        }
        out.push([sx, sy, Math.exp(sl)]);
      }
      return out;
    }

    async prepare(onStatus) {
      const st = this.parsed.stats;
      const [la0, la1, lo0, lo1] = st.bounds;
      const span = Math.max(la1 - la0, lo1 - lo0, 1.2);

      if (onStatus) onStatus('Loading crisp icons & borders...');
      const [carImg, planeImg, borders] = await Promise.all([
        loadLocalIcon('/static/icons/car.png'),
        loadLocalIcon('/static/icons/plane.png'),
        loadBorderLines(),
      ]);
      this.carImg = carImg;
      this.planeImg = planeImg;
      this.borders = borders;

      if (onStatus) onStatus('Loading 3D relief base satellite map...');
      const basePad = Math.max(12.0, span * 0.95);
      const baseZ = span > 55 ? 3 : 4;
      const basePatch = await buildTerrainPatch(
        clamp(la0 - basePad, -68, 72),
        clamp(la1 + basePad, -68, 72),
        clamp(lo0 - basePad, -175, 175),
        clamp(lo1 + basePad, -175, 175),
        baseZ,
        { maxTiles: 42, useRoads: false, reliefPow: 2.0, featherPx: 0 }
      );
      this.patches = [basePatch];

      if (onStatus) onStatus('Loading regional 3D hillshade & highways...');
      const widePad = Math.max(2.6, span * 0.35);
      const zWide = span < 3.5 ? 8 : (span < 8 ? 7 : (span < 18 ? 6 : 5));
      const widePatch = await buildTerrainPatch(
        clamp(la0 - widePad, -68, 72),
        clamp(la1 + widePad, -68, 72),
        clamp(lo0 - widePad, -175, 175),
        clamp(lo1 + widePad, -175, 175),
        zWide,
        { maxTiles: 42, useRoads: zWide >= 7, reliefPow: 2.2, featherPx: 64 }
      );
      this.patches.push(widePatch);

      const home = this.parsed.hubs[0];
      if (home && zWide < 9) {
        if (onStatus) onStatus('Loading ultra-sharp home terrain & roads...');
        const homePatch = await buildTerrainPatch(
          clamp(home.lat - 1.35, -68, 72),
          clamp(home.lat + 1.35, -68, 72),
          clamp(home.lon - 1.55, -175, 175),
          clamp(home.lon + 1.55, -175, 175),
          9,
          { maxTiles: 36, useRoads: true, reliefPow: 2.5, featherPx: 64 }
        );
        this.patches.push(homePatch);
      }
      // Street-level z=12 patch right over home city for TRUE full-zoom local tracing!
      if (home) {
        const hb = this.homeBounds || [home.lat - 0.08, home.lat + 0.08, home.lon - 0.09, home.lon + 0.09];
        const padLat = Math.max(0.05, (hb[1] - hb[0]) * 0.25);
        const padLon = Math.max(0.06, (hb[3] - hb[2]) * 0.25);
        if (onStatus) onStatus('Loading street-level local city map (z=12)...');
        const streetPatch = await buildTerrainPatch(
          clamp(hb[0] - padLat, -68, 72),
          clamp(hb[1] + padLat, -68, 72),
          clamp(hb[2] - padLon, -175, 175),
          clamp(hb[3] + padLon, -175, 175),
          12,
          { maxTiles: 36, useRoads: true, reliefPow: 2.2, featherPx: 64 }
        );
        this.patches.push(streetPatch);
      }
      // On wide multi-country trips, also add a crisp z=7 terrain+road patch on the farthest hub cluster!
      if (home && span > 18 && this.parsed.hubs.length >= 2) {
        let farHub = home, farD = 0;
        for (const h of this.parsed.hubs) {
          const d = havKm([home.lat, home.lon], [h.lat, h.lon]);
          if (d > farD) { farD = d; farHub = h; }
        }
        if (farD > 1200) {
          if (onStatus) onStatus('Loading destination country 3D terrain...');
          const destPatch = await buildTerrainPatch(
            clamp(farHub.lat - 6.0, -68, 72),
            clamp(farHub.lat + 6.0, -68, 72),
            clamp(farHub.lon - 6.5, -175, 175),
            clamp(farHub.lon + 6.5, -175, 175),
            7,
            { maxTiles: 36, useRoads: true, reliefPow: 2.3, featherPx: 64 }
          );
          this.patches.push(destPatch);
        }
      }
      this.patches.sort((a, b) => a.z - b.z);

      if (onStatus) onStatus('Synthesizing beat soundtrack...');
      this.audioBuf = await renderAudioBuffer(this.dur, this.music);
    }

    _sampleTerrain(ctx, cmx, cmy, spanLon) {
      const mSpanX = spanLon / 360;
      const mSpanY = mSpanX * (H / W);
      const vx0 = cmx - mSpanX * 0.5, vx1 = cmx + mSpanX * 0.5;
      const vy0 = cmy - mSpanY * 0.5, vy1 = cmy + mSpanY * 0.5;

      ctx.fillStyle = '#081222';
      ctx.fillRect(0, 0, W, H);
      for (const p of this.patches) {
        if (spanLon > 30 && p.z >= 7) continue;
        if (spanLon > 14 && p.z >= 9) continue;
        if (spanLon > 1.3 && p.z >= 12) continue;
        const ix0 = Math.max(vx0, p.mx0), ix1 = Math.min(vx1, p.mx1);
        const iy0 = Math.max(vy0, p.my0), iy1 = Math.min(vy1, p.my1);
        if (ix1 <= ix0 || iy1 <= iy0) continue;
        const pmw = p.mx1 - p.mx0, pmh = p.my1 - p.my0;
        const sx = (ix0 - p.mx0) / pmw * p.w;
        const sy = (iy0 - p.my0) / pmh * p.h;
        const sw = (ix1 - ix0) / pmw * p.w;
        const sh = (iy1 - iy0) / pmh * p.h;
        const dx = (ix0 - vx0) / mSpanX * W;
        const dy = (iy0 - vy0) / mSpanY * H;
        const dw = (ix1 - ix0) / mSpanX * W;
        const dh = (iy1 - iy0) / mSpanY * H;
        if (dw < 2 || dh < 2) continue;
        ctx.drawImage(p.canvas, sx, sy, sw, sh, dx, dy, dw, dh);
      }
      return { vx0, vy0, mSpanX, mSpanY };
    }

    _drawIcon(ctx, mode, x, y, angleDeg, sizePx) {
      const img = mode === 'flight' ? this.planeImg : this.carImg;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angleDeg * Math.PI / 180);
      ctx.shadowColor = 'rgba(0,0,0,0.68)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 5;
      if (img && img.width > 0) {
        ctx.drawImage(img, -sizePx * 0.5, -sizePx * 0.5, sizePx, sizePx);
      } else if (mode === 'flight') {
        drawVectorPlane(ctx, sizePx);
      } else {
        drawVectorCar(ctx, sizePx);
      }
      ctx.restore();
    }

    _drawPreviewWatermark(ctx) {
      ctx.save();
      ctx.translate(W * 0.5, H * 0.5);
      ctx.rotate(-Math.PI / 6);
      ctx.font = `900 42px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      for (let y = -520; y <= 520; y += 260) {
        ctx.fillText('PREVIEW · PAY ₹49 TO UNLOCK', 0, y);
      }
      ctx.restore();
    }

    renderFrame(fi, watermark) {
      fi = clamp(fi | 0, 0, this.totalF - 1);
      const t = fi / FPS;
      const ctx = this.ctx;
      const st = this.parsed.stats;
      const isFinale = t >= this.finaleStart;
      const [cmx, cmy, spanLon] = this.smoothCam[fi];

      // 1) Crisp multi-zoom 3D relief satellite mosaic
      const { vx0, vy0, mSpanX, mSpanY } = this._sampleTerrain(ctx, cmx, cmy, spanLon);
      const toPx = (mx, my) => [(mx - vx0) / mSpanX * W, (my - vy0) / mSpanY * H];

      // 2) Thin crisp white TopoJSON country borders (viewport-culled & antimeridian-safe)
      if (this.borders.length) {
        ctx.save();
        ctx.strokeStyle = `rgba(255,255,255,${spanLon > 12 ? 0.44 : 0.36})`;
        ctx.lineWidth = 1.6;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (const arc of this.borders) {
          let moved = false, prevX = 0;
          for (let k = 0; k < arc.length; k++) {
            const [px, py] = toPx(arc[k][0], arc[k][1]);
            const inPad = px >= -120 && px <= W + 120 && py >= -120 && py <= H + 120;
            if (!moved || Math.abs(px - prevX) > W * 1.5) {
              if (inPad) { ctx.moveTo(px, py); moved = true; } else { moved = false; }
            } else {
              ctx.lineTo(px, py);
              if (!inPad) moved = false;
            }
            prevX = px;
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      // 3) Live local street-by-street GPS trace + chronological intercity route trails!
      let activeIdx = null, activeU = 0, activePos = null, activeAng = 0, activeMode = 'car';
      let isLocalPhase = false, localDay = '', localCur = 0, localU = 0;
      let kmSum = 0;

      if (this.hasLocal && t >= this.introEnd) {
        const lu = t < this.localEnd
          ? clamp01((t - this.introEnd) / Math.max(0.5, this.localEnd - this.introEnd))
          : 1.0;
        isLocalPhase = t < this.localEnd;
        localU = lu;
        localCur = Math.max(0, Math.min(this.homeEdgesM.length, Math.floor(lu * this.homeEdgesM.length)));
        if (localCur > 0) {
          localDay = this.homeEdgesM[Math.min(this.homeEdgesM.length - 1, localCur - 1)][0];
        }
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        // Draw crisp glowing local street web (bright during local zoom, softer underneath wide view)
        const alphaGlow = isLocalPhase ? 0.42 : (spanLon < 1.2 ? 0.30 : 0.16);
        const alphaCore = isLocalPhase ? 0.94 : (spanLon < 1.2 ? 0.72 : 0.40);
        const wGlow = isLocalPhase ? 5.8 : 3.2;
        const wCore = isLocalPhase ? 2.4 : 1.3;
        ctx.beginPath();
        for (let k = 0; k < localCur; k++) {
          const e = this.homeEdgesM[k];
          const [x1, y1] = toPx(e[1], e[2]);
          const [x2, y2] = toPx(e[3], e[4]);
          if ((x1 < -40 && x2 < -40) || (x1 > W + 40 && x2 > W + 40) || (y1 < -40 && y2 < -40) || (y1 > H + 40 && y2 > H + 40)) continue;
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        }
        ctx.strokeStyle = `rgba(255,168,40,${alphaGlow})`; ctx.lineWidth = wGlow; ctx.stroke();
        ctx.strokeStyle = `rgba(255,232,130,${alphaCore})`; ctx.lineWidth = wCore; ctx.stroke();

        // Highlight active local street car tip!
        if (isLocalPhase && localCur > 0) {
          const head = this.homeEdgesM[Math.min(this.homeEdgesM.length - 1, localCur - 1)];
          const p0 = toPx(head[1], head[2]);
          const p1 = toPx(head[3], head[4]);
          activePos = p1;
          activeAng = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI;
          activeMode = 'car';
        }
        ctx.restore();
      }

      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      for (let i = 0; i < this.legs.length; i++) {
        const [t0, t1] = this.legWins[i];
        if (t < t0) break;
        const leg = this.legs[i];
        const pts = this.legPaths[i];
        let subPts;
        if (t >= t1) {
          kmSum += leg.km || 0;
          subPts = pts;
        } else {
          const rawU = (t - t0) / Math.max(1e-5, t1 - t0);
          // Match camera arrival hold: travel during 0..0.78, pause cleanly on arrived city during 0.78..1.0
          const u = easeIO(rawU / 0.78);
          kmSum += (leg.km || 0) * u;
          activeIdx = i; activeU = u; activeMode = leg.mode;
          const fiP = u * (pts.length - 1);
          const k0 = Math.min(pts.length - 2, Math.floor(fiP));
          const fu = fiP - k0;
          const hx = lerp(pts[k0][0], pts[k0 + 1][0], fu);
          const hy = lerp(pts[k0][1], pts[k0 + 1][1], fu);
          subPts = pts.slice(0, k0 + 1).concat([[hx, hy]]);
          const p0 = toPx(pts[k0][0], pts[k0][1]);
          const p1 = toPx(pts[k0 + 1][0], pts[k0 + 1][1]);
          activePos = toPx(hx, hy);
          activeAng = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI;
        }
        if (subPts.length < 2) continue;
        const isAct = activeIdx === i;
        const buildPath = () => {
          ctx.beginPath();
          const [sx0, sy0] = toPx(subPts[0][0], subPts[0][1]);
          ctx.moveTo(sx0, sy0);
          for (let k = 1; k < subPts.length; k++) {
            const [sx, sy] = toPx(subPts[k][0], subPts[k][1]);
            ctx.lineTo(sx, sy);
          }
        };
        if (leg.mode === 'flight') {
          buildPath(); ctx.strokeStyle = 'rgba(6,18,30,0.6)'; ctx.lineWidth = isAct ? 11 : 8; ctx.stroke();
          buildPath(); ctx.strokeStyle = isAct ? 'rgba(0,210,255,0.68)' : 'rgba(0,210,255,0.44)'; ctx.lineWidth = isAct ? 8 : 6; ctx.stroke();
          buildPath(); ctx.strokeStyle = isAct ? 'rgba(170,245,255,0.98)' : 'rgba(170,245,255,0.78)'; ctx.lineWidth = isAct ? 4 : 3; ctx.stroke();
        } else {
          buildPath(); ctx.strokeStyle = 'rgba(24,14,4,0.58)'; ctx.lineWidth = isAct ? 10 : 7; ctx.stroke();
          buildPath(); ctx.strokeStyle = isAct ? 'rgba(255,168,40,0.78)' : 'rgba(255,168,40,0.46)'; ctx.lineWidth = isAct ? 7 : 5; ctx.stroke();
          buildPath(); ctx.strokeStyle = isAct ? 'rgba(255,232,130,0.98)' : 'rgba(255,232,130,0.72)'; ctx.lineWidth = isAct ? 4 : 2.2; ctx.stroke();
        }
      }
      ctx.restore();

      // 4) Soft top/bottom vignette
      ctx.drawImage(this.vig, 0, 0);

      // 5) Visited-only minimal solid pin dots (ZERO pulsing/round circles!)
      const labelAlpha = {};
      if (isFinale) {
        const fu = clamp01((t - this.finaleStart) / 1.1);
        for (const h of this.finaleHubs) labelAlpha[h.name] = fu;
      } else if (t < this.introEnd || activeIdx === null) {
        labelAlpha[this.homeName] = clamp01(t / 0.5);
      } else {
        const lg = this.legs[activeIdx];
        const [t0] = this.legWins[activeIdx];
        labelAlpha[lg.from] = 0.92;
        if (activeU > 0.25) labelAlpha[lg.to] = clamp01((activeU - 0.25) / 0.35);
        if (activeIdx > 0) {
          const prevC = this.legs[activeIdx - 1].from;
          if (!(prevC in labelAlpha)) labelAlpha[prevC] = Math.max(0, 0.55 * (1 - (t - t0) / 1.6));
        }
      }

      for (const h of this.parsed.hubs) {
        if (t < (this.firstVisit[h.name] ?? 999)) continue;
        const [px, py] = toPx(...llToM(h.lat, h.lon));
        if (px < -40 || px > W + 40 || py < -40 || py > H + 40) continue;
        const isCurr = activeIdx !== null && (h.name === this.legs[activeIdx].to || h.name === this.legs[activeIdx].from);
        const isAnchor = this.finaleHubs.some(a => a.name === h.name);
        const r = (isCurr || (isFinale && isAnchor)) ? 9 : (isAnchor ? 6 : 5);
        const dotCol = h.name === this.homeName ? '#fff08c' : (h.mode === 'flight' ? '#00e8ff' : '#ffd44c');
        ctx.fillStyle = 'rgba(8,12,20,0.88)';
        ctx.beginPath(); ctx.arc(px, py, r + 2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = dotCol;
        ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
      }

      // 6) Borderless crisp progressive labels
      for (const [name, alp] of Object.entries(labelAlpha)) {
        if (alp <= 0.03 || !this.coords[name]) continue;
        const [px, py] = toPx(...llToM(...this.coords[name]));
        if (px < 24 || px > W - 24 || py < 260 || py > H - 280) continue;
        const isDst = activeIdx !== null && name === this.legs[activeIdx].to;
        const fSize = isFinale ? 26 : ((isDst || t < this.introEnd) ? 32 : 27);
        const align = px > W * 0.62 ? 'right' : (px < W * 0.30 ? 'left' : 'center');
        const ox = align === 'right' ? -18 : (align === 'left' ? 18 : 0);
        const oy = -28;
        const col = (name === this.homeName || isDst) ? '#fff096' : '#f5f8ff';
        drawShadowedText(ctx, clamp(px + ox, 34, W - 34), clamp(py + oy, 265, H - 280), name.toUpperCase(), `800 ${fSize}px ${FONT}`, col, align, alp);
      }

      // 7) Active vehicle spotlight glow + crisp tangent-rotated icon
      if (activePos && !isFinale) {
        const [ax, ay] = activePos;
        const gImg = activeMode === 'flight' ? this.glowAir : this.glowCar;
        ctx.drawImage(gImg, ax - gImg.width * 0.5, ay - gImg.height * 0.5);
        this._drawIcon(ctx, activeMode, ax, ay, activeAng, activeMode === 'flight' ? 76 : 62);
      }

      // 8) Top-left Travel Journal Header
      drawShadowedText(ctx, 58, 102, `${st.year || '2026'}  ·  ${this.headerTag}`, `700 22px ${FONT}`, 'rgba(242,198,98,0.95)', 'left');
      let titleTxt = this.homeName.toUpperCase();
      let subTxt = `${titleCase(this.homeName)} · Journey Begins`;
      if (isFinale) {
        const hc = this.parsed.hubs.length;
        titleTxt = `${hc} ${hc === 1 ? 'CITY' : 'CITIES'}`;
        subTxt = `${st.trips} trips  ·  ${st.flights} flights`;
      } else if (isLocalPhase) {
        titleTxt = this.homeName.toUpperCase();
        subTxt = `${fmtShortDate(localDay) ? fmtShortDate(localDay) + ' · ' : ''}LOCAL ROUTES (${localCur.toLocaleString()} / ${this.homeEdgesM.length.toLocaleString()})`;
      } else if (activeIdx !== null) {
        const lg = this.legs[activeIdx];
        titleTxt = lg.to.toUpperCase();
        subTxt = `${lg.date ? lg.date + ' · ' : ''}${lg.mode.toUpperCase()} FROM ${titleCase(lg.from)}`;
      }
      drawShadowedText(ctx, 58, 152, titleTxt, `800 54px ${FONT}`, '#faf6ec', 'left');
      drawShadowedText(ctx, 58, 206, subTxt, `500 26px ${FONT}`, 'rgba(215,210,196,0.92)', 'left');

      // 9) Top-right horizontal car / plane glass toggle pill
      const rx = W - 196, ry = 98;
      ctx.save();
      drawRoundedRect(ctx, rx, ry, 142, 58, 29);
      ctx.fillStyle = 'rgba(14,16,18,0.78)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,245,220,0.22)';
      ctx.lineWidth = 2;
      ctx.stroke();
      const isFly = activeMode === 'flight' && !isFinale && activeIdx !== null;
      const isDrv = !isFly && !isFinale;
      if (isDrv) {
        drawRoundedRect(ctx, rx + 8, ry + 8, 60, 42, 21);
        ctx.fillStyle = 'rgba(242,178,52,0.34)';
        ctx.fill();
      }
      if (isFly) {
        drawRoundedRect(ctx, rx + 74, ry + 8, 60, 42, 21);
        ctx.fillStyle = 'rgba(56,215,255,0.34)';
        ctx.fill();
      }
      ctx.globalAlpha = isDrv ? 1.0 : 0.4;
      this._drawIcon(ctx, 'car', rx + 38, ry + 29, 0, 32);
      ctx.globalAlpha = isFly ? 1.0 : 0.4;
      this._drawIcon(ctx, 'flight', rx + 104, ry + 29, -35, 28);
      ctx.restore();

      // 10) Bottom odometer + timeline progress bar OR Finale stats card
      const scaledKm = (t < this.introEnd)
        ? 0
        : (isLocalPhase
          ? st.total_km * (this.legs.length <= 1 ? localU : 0.22 * localU)
          : (this.totalLegKm > 0
            ? (this.hasLocal ? st.total_km * (0.22 + 0.78 * (kmSum / this.totalLegKm)) : st.total_km * (kmSum / this.totalLegKm))
            : st.total_km * clamp01(t / this.finaleStart)));
      if (!isFinale) {
        drawShadowedText(ctx, W * 0.5, 1612, 'DISTANCE TRAVELLED', `700 21px ${FONT}`, 'rgba(242,198,98,0.94)', 'center');
        const numStr = Math.round(scaledKm).toLocaleString();
        const unitStr = ' km';
        ctx.font = `800 96px ${FONT}`; const wn = ctx.measureText(numStr).width;
        ctx.font = `700 42px ${FONT}`; const wu = ctx.measureText(unitStr).width;
        const hx = W * 0.5 - (wn + wu) * 0.5;
        drawShadowedText(ctx, hx, 1682, numStr, `800 96px ${FONT}`, '#fcf8f0', 'left');
        drawShadowedText(ctx, hx + wn, 1694, unitStr, `700 42px ${FONT}`, 'rgba(242,192,78,0.96)', 'left');

        // Minimal chapter timeline bar
        const tx0 = 96, tx1 = W - 96, ty = 1788;
        const prog = clamp01(t / Math.max(1, this.finaleStart));
        const dx = lerp(tx0, tx1, prog);
        ctx.save();
        ctx.strokeStyle = 'rgba(255,248,230,0.34)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(tx0, ty); ctx.lineTo(tx1, ty); ctx.stroke();
        ctx.strokeStyle = 'rgba(242,192,78,0.92)'; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(tx0, ty); ctx.lineTo(dx, ty); ctx.stroke();
        ctx.fillStyle = '#ffd660';
        ctx.beginPath(); ctx.arc(dx, ty, 8, 0, Math.PI * 2); ctx.fill();
        const ticks = [[0, this.homeName.slice(0, 10).toUpperCase()], [0.35, 'ROUTE'], [0.72, 'TRIPS'], [1, 'END']];
        for (const [ut, lbl] of ticks) {
          const xk = lerp(tx0, tx1, ut);
          ctx.strokeStyle = 'rgba(255,248,230,0.42)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(xk, ty - 8); ctx.lineTo(xk, ty + 8); ctx.stroke();
          drawShadowedText(ctx, xk, ty + 24, lbl, `600 18px ${FONT}`, 'rgba(225,220,206,0.82)', 'center');
        }
        ctx.restore();
      } else {
        const numStr = Math.round(st.total_km).toLocaleString();
        const unitStr = ' km';
        ctx.font = `800 96px ${FONT}`; const wn = ctx.measureText(numStr).width;
        ctx.font = `700 42px ${FONT}`; const wu = ctx.measureText(unitStr).width;
        const hx = W * 0.5 - (wn + wu) * 0.5;
        drawShadowedText(ctx, hx, 1456, numStr, `800 96px ${FONT}`, '#fffcf4', 'left');
        drawShadowedText(ctx, hx + wn, 1468, unitStr, `700 42px ${FONT}`, 'rgba(242,192,78,0.98)', 'left');

        const fu = easeIO((t - this.finaleStart - 0.3) / 0.8);
        if (fu > 0.02) {
          const cols = [
            [W * 0.20, String(st.trips), 'trips', '#ff5c91'],
            [W * 0.50, String(st.flights > 0 ? st.flights : st.trains), st.flights > 0 ? 'flights' : 'train rides', '#38dcff'],
            [W * 0.80, `${st.pct_earth}%`, 'around the Earth', '#f5cd56'],
          ];
          for (const [cx, val, lbl, vc] of cols) {
            drawShadowedText(ctx, cx, 1580, val, `900 74px ${FONT}`, vc, 'center', fu);
            drawShadowedText(ctx, cx, 1640, lbl, `600 24px ${FONT}`, '#ebe8de', 'center', fu);
          }

          ctx.save();
          ctx.globalAlpha = fu;
          ctx.font = `800 28px ${FONT}`;
          const pw = Math.min(W - 80, ctx.measureText(this.punchline).width + 76);
          const px0 = W * 0.5 - pw * 0.5, py0 = 1700;
          drawRoundedRect(ctx, px0, py0, pw, 68, 34);
          ctx.fillStyle = 'rgba(252,250,244,0.96)';
          ctx.fill();
          ctx.fillStyle = '#0e121a';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(this.punchline, W * 0.5, py0 + 35);
          ctx.restore();

          drawShadowedText(
            ctx, W * 0.5, 1802,
            `3D Relief Satellite Map  ·  ${st.home_visits}× ${titleCase(this.homeName)}`,
            `600 20px ${FONT}`, 'rgba(215,210,196,0.85)', 'center', fu
          );
        }
      }

      if (watermark) this._drawPreviewWatermark(ctx);
    }

    startPreviewLoop() {
      this.stopPreview();
      const t0 = performance.now();
      const step = () => {
        const elapsed = Math.max(0, (performance.now() - t0) / 1000) % this.dur;
        const fi = clamp(Math.floor(elapsed * FPS), 0, this.totalF - 1);
        this.renderFrame(fi, true);
        this.rafId = requestAnimationFrame(step);
      };
      this.rafId = requestAnimationFrame(step);
    }

    stopPreview() {
      if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    }

    async exportCleanVideo(onProgress) {
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('Video export is not supported in this browser. Open in Chrome or Safari.');
      }
      this.stopPreview();
      const candidates = [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = candidates.find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const stream = this.canvas.captureStream(FPS);
      let audioCtx = null, srcNode = null;
      if (this.audioBuf) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) {
          audioCtx = new AC();
          if (audioCtx.state === 'suspended') await audioCtx.resume();
          const dest = audioCtx.createMediaStreamDestination();
          srcNode = audioCtx.createBufferSource();
          srcNode.buffer = this.audioBuf;
          srcNode.connect(dest);
          dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
        }
      }
      const chunks = [];
      let rec;
      try {
        rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 10_000_000 } : { videoBitsPerSecond: 10_000_000 });
      } catch (_) {
        rec = new MediaRecorder(stream);
      }
      rec.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      const doneP = new Promise((resolve, reject) => {
        rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || mimeType || `video/${ext}` }));
        rec.onerror = e => reject(e.error || new Error('Recording failed.'));
      });

      this.renderFrame(0, false);
      rec.start(500);
      if (srcNode) srcNode.start(0);
      const startT = performance.now();
      const totalMs = this.dur * 1000;
      try {
        await new Promise((resolve, reject) => {
          const tick = () => {
            try {
              const elapsed = Math.max(0, performance.now() - startT);
              const fi = clamp(Math.floor((elapsed / 1000) * FPS), 0, this.totalF - 1);
              this.renderFrame(fi, false);
              if (onProgress) onProgress(Math.min(99, Math.round((elapsed / totalMs) * 100)));
              if (elapsed >= totalMs) return resolve();
              requestAnimationFrame(tick);
            } catch (err) { reject(err); }
          };
          requestAnimationFrame(tick);
        });
      } finally {
        if (rec.state !== 'inactive') { try { rec.stop(); } catch (_) {} }
        if (srcNode) { try { srcNode.stop(); } catch (_) {} }
        if (audioCtx) { try { await audioCtx.close(); } catch (_) {} }
        stream.getTracks().forEach(t => t.stop());
      }
      const blob = await doneP;
      const finalExt = (blob.type || '').includes('mp4') ? 'mp4' : 'webm';
      if (onProgress) onProgress(100);
      return { blob, ext: finalExt, mimeType: blob.type };
    }
  }

  const POPULAR_CITIES = {
    'CHANDIGARH': [30.7333, 76.7794], 'MOHALI': [30.7046, 76.7179], 'PANCHKULA': [30.6942, 76.8606],
    'LUDHIANA': [30.9010, 75.8573], 'AMRITSAR': [31.6340, 74.8723], 'JALANDHAR': [31.3260, 75.5762],
    'PATIALA': [30.3398, 76.3869], 'BATHINDA': [30.2110, 74.9455], 'FAZILKA': [30.4021, 74.0284],
    'ABOHAR': [30.1453, 74.1993], 'FIROZPUR': [30.9237, 74.6148], 'DELHI': [28.6139, 77.2090],
    'NEW DELHI': [28.6139, 77.2090], 'NOIDA': [28.5355, 77.3910], 'GURUGRAM': [28.4595, 77.0266],
    'JAIPUR': [26.9124, 75.7873], 'UDAIPUR': [24.5854, 73.7125], 'JODHPUR': [26.2389, 73.0243],
    'AGRA': [27.1767, 78.0081], 'SHIMLA': [31.1048, 77.1734], 'MANALI': [32.2432, 77.1892],
    'KASOL': [32.0099, 77.3149], 'DHARAMSHALA': [32.2190, 76.3234], 'RISHIKESH': [30.0869, 78.2676],
    'DEHRADUN': [30.3165, 78.0322], 'MUSSOORIE': [30.4598, 78.0644], 'NAINITAL': [29.3919, 79.4542],
    'LEH': [34.1526, 77.5771], 'SRINAGAR': [34.0837, 74.7973], 'JAMMU': [32.7266, 74.8570],
    'MUMBAI': [19.0760, 72.8777], 'PUNE': [18.5204, 73.8567], 'GOA': [15.2993, 74.1240],
    'BENGALURU': [12.9716, 77.5946], 'HYDERABAD': [17.3850, 78.4867], 'CHENNAI': [13.0827, 80.2707],
    'KOCHI': [9.9312, 76.2673], 'KOLKATA': [22.5726, 88.3639], 'VARANASI': [25.3176, 82.9739],
    'AYODHYA': [26.7922, 82.1998], 'AHMEDABAD': [23.0225, 72.5714], 'SURAT': [21.1702, 72.8311],
    'INDORE': [22.7196, 75.8577], 'BHOPAL': [23.2599, 77.4126], 'LUCKNOW': [26.8467, 80.9462],
    'DUBAI': [25.2048, 55.2708], 'ABU DHABI': [24.4539, 54.3773], 'BANGKOK': [13.7563, 100.5018],
    'PHUKET': [7.8804, 98.3923], 'BALI': [-8.3405, 115.0920], 'SINGAPORE': [1.3521, 103.8198],
    'LONDON': [51.5072, -0.1276], 'PARIS': [48.8566, 2.3522], 'TOKYO': [35.6762, 139.6503],
  };

  async function geocodeCity(query) {
    const clean = String(query || '').trim();
    if (!clean) throw new Error('Enter a city name for every stop.');
    const key = clean.toUpperCase();
    if (POPULAR_CITIES[key]) {
      return { name: key.slice(0, 16), lat: POPULAR_CITIES[key][0], lon: POPULAR_CITIES[key][1] };
    }
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(clean)}&count=1&format=json`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Could not find location "${clean}".`);
    const d = await r.json();
    if (!d.results || !d.results.length) throw new Error(`City not found: "${clean}". Try a nearby major city.`);
    const hit = d.results[0];
    return {
      name: String(hit.name || clean).toUpperCase().slice(0, 16),
      lat: Number(hit.latitude),
      lon: Number(hit.longitude),
    };
  }

  async function buildManualTrip(stops, year, onStatus) {
    if (!Array.isArray(stops) || stops.length < 2) {
      throw new Error('Add at least 2 cities to build a trip reel.');
    }
    if (onStatus) onStatus('Finding city coordinates...');
    const resolved = [];
    const seenNames = new Map();
    for (const s of stops.slice(0, 10)) {
      const g = await geocodeCity(s.city);
      const count = (seenNames.get(g.name) || 0) + 1;
      seenNames.set(g.name, count);
      resolved.push({
        name: g.name,
        lat: g.lat,
        lon: g.lon,
        mode: ['car', 'train', 'flight'].includes(s.mode) ? s.mode : 'car',
        date: s.date || '',
      });
    }

    const hubMap = new Map();
    for (const p of resolved) {
      if (!hubMap.has(p.name)) {
        hubMap.set(p.name, { lat: p.lat, lon: p.lon, count: 1, name: p.name, mode: p.mode });
      } else {
        hubMap.get(p.name).count++;
      }
    }
    const hubs = [...hubMap.values()];
    const home = hubs[0];
    const yr = String(year || '2026').slice(0, 4);

    const legs = [];
    let totalKm = 0, flights = 0, trains = 0, carKm = 0;
    let dateMin = '', dateMax = '';
    for (let i = 0; i < resolved.length - 1; i++) {
      const a = resolved[i], b = resolved[i + 1];
      if (a.name === b.name) continue;
      const gc = havKm([a.lat, a.lon], [b.lat, b.lon]);
      if (gc < 2) continue;
      const rawMode = b.mode || 'car';
      const effMode = (rawMode === 'flight' || gc > 900) ? 'flight' : (rawMode === 'train' ? 'train' : 'car');
      const effKm = Math.round(gc * (effMode === 'flight' ? 1.03 : 1.24) * 10) / 10;
      if (b.date) {
        if (!dateMin || b.date < dateMin) dateMin = b.date;
        if (!dateMax || b.date > dateMax) dateMax = b.date;
      }
      totalKm += effKm;
      if (effMode === 'flight') flights++;
      else if (effMode === 'train') trains++;
      else carKm += effKm;
      legs.push({
        from: a.name,
        to: b.name,
        mode: effMode,
        km: effKm,
        intl: gc > 1400,
        date: fmtShortDate(b.date),
      });
    }
    if (!legs.length) throw new Error('Pick at least 2 different cities.');

    const lats = hubs.map(h => h.lat);
    const lons = hubs.map(h => h.lon);
    const fileHash = await hashText('manual:' + JSON.stringify({ yr, stops: resolved.map(r => [r.name, r.mode, r.date]) }));
    const lastStop = resolved[resolved.length - 1];

    return {
      file_hash: fileHash,
      stats: {
        year: yr,
        date_start: dateMin || `${yr}-01-01`,
        date_end: dateMax || `${yr}-12-31`,
        total_km: Math.round(totalKm),
        pct_earth: Math.max(1, Math.round(totalKm / 40075 * 100)),
        trips: legs.length,
        flights,
        trains,
        bike_km: 0,
        car_km: Math.round(carKm),
        total_visits: resolved.length,
        glitches_removed: 0,
        home_name: home.name,
        home_visits: home.count,
        top_cities: hubs.slice(0, 8).map(h => ({ name: h.name, lat: h.lat, lon: h.lon, visits: h.count, mode: h.mode })),
        bounds: [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)],
        default_punchline: `${titleCase(home.name)} to ${titleCase(lastStop.name)} — ${Math.round(totalKm).toLocaleString()} km`,
      },
      hubs,
      legs,
      home_edges: [],
      home_bounds: [home.lat - 0.06, home.lat + 0.06, home.lon - 0.07, home.lon + 0.07],
      web_edges: [],
    };
  }

  global.MapReel = { parseTimeline, buildManualTrip, POPULAR_CITIES: Object.keys(POPULAR_CITIES), MapReelEngine };
})(window);
