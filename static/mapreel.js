/* MapReel Studio — 100% Client-Side Timeline Parser, Curved-Globe Renderer, Web Audio & Exporter */
(function (global) {
  'use strict';

  const W = 1080, H = 1920, FPS = 24;
  const MTY = 305, MHS = H - MTY;
  const PALETTE = [
    [0, 240, 255], [66, 255, 178], [255, 186, 56],
    [255, 98, 162], [124, 226, 255], [255, 224, 72], [255, 138, 68]
  ];
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

  function havKm(a, b) {
    const r = 6371.0;
    const p1 = a[0] * Math.PI / 180, p2 = b[0] * Math.PI / 180;
    const dp = (b[0] - a[0]) * Math.PI / 180;
    const dl = (b[1] - a[1]) * Math.PI / 180;
    const x = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(Math.min(1, x)));
  }

  function parseLatLng(val) {
    if (typeof val === 'string') {
      const parts = val.replace(/°/g, '').split(',');
      if (parts.length === 2) {
        const la = parseFloat(parts[0].trim()), lo = parseFloat(parts[1].trim());
        if (Number.isFinite(la) && Number.isFinite(lo)) return [la, lo];
      }
    } else if (val && typeof val === 'object') {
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

  function ll2tile(lat, lon, z) {
    const n = 2 ** z;
    const x = Math.floor((lon + 180) / 360 * n);
    const lr = Math.max(-85, Math.min(85, lat)) * Math.PI / 180;
    const y = Math.floor((1 - Math.asinh(Math.tan(lr)) / Math.PI) / 2 * n);
    return [x, y];
  }

  function ll2px(lat, lon, z, x0, y0) {
    const n = 2 ** z;
    const x = (lon + 180) / 360 * n * 256 - x0 * 256;
    const lr = Math.max(-85, Math.min(85, lat)) * Math.PI / 180;
    const y = (1 - Math.asinh(Math.tan(lr)) / Math.PI) / 2 * n * 256 - y0 * 256;
    return [x, y];
  }

  function easeIO(u) {
    u = Math.max(0, Math.min(1, u));
    return u * u * u * (u * (u * 6 - 15) + 10);
  }

  function titleCase(s) {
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

  async function parseTimeline(file, onStatus) {
    if (onStatus) onStatus('Reading Timeline JSON locally (never uploaded)...');
    const text = await file.text();
    const data = JSON.parse(text);

    let totalKm = 0, tripsGe10 = 0, flights = 0, trains = 0, bikeKm = 0, carKm = 0, glitches = 0;
    let visits = [];
    const pathsAll = [];
    let dateMin = '', dateMax = '';
    const trackDate = d => {
      if (!d) return;
      if (!dateMin || d < dateMin) dateMin = d;
      if (!dateMax || d > dateMax) dateMax = d;
    };

    if (Array.isArray(data.semanticSegments)) {
      for (const s of data.semanticSegments) {
        const day = typeof s.startTime === 'string' && s.startTime.length >= 10 ? s.startTime.slice(0, 10) : '';
        trackDate(day);
        if (s.visit) {
          try {
            const ll = parseLatLng(s.visit.topCandidate.placeLocation.latLng);
            if (validCoord(ll)) visits.push(ll);
          } catch (_) {}
        } else if (s.activity) {
          const a = s.activity;
          const tp = String((a.topCandidate && a.topCandidate.type) || '').toUpperCase();
          const dm = Number(a.distanceMeters || 0);
          const c1 = parseLatLng(a.start && a.start.latLng);
          const c2 = parseLatLng(a.end && a.end.latLng);
          if (!validCoord(c1) || !validCoord(c2) || dm / 1000 > 18000) {
            glitches++;
            continue;
          }
          const km = dm / 1000;
          totalKm += km;
          if (km >= 10) tripsGe10++;
          if (tp.includes('FLY')) flights++;
          else if (tp.includes('TRAIN')) trains++;
          if (tp.includes('MOTOR') || tp.includes('BIKE')) bikeKm += km;
          else if (tp.includes('VEHICLE') || tp.includes('DRIVE') || tp.includes('CAR')) carKm += km;
        } else if (Array.isArray(s.timelinePath)) {
          const pts = [];
          for (const pt of s.timelinePath) {
            const ll = parseLatLng(pt && pt.point);
            if (validCoord(ll)) pts.push([Math.round(ll[0] * 1e5) / 1e5, Math.round(ll[1] * 1e5) / 1e5]);
          }
          if (pts.length >= 2) pathsAll.push([day, pts]);
        }
      }
    } else if (Array.isArray(data.timelineObjects)) {
      for (const obj of data.timelineObjects) {
        if (obj.placeVisit) {
          const ll = parseLatLng(obj.placeVisit.location);
          if (validCoord(ll)) visits.push(ll);
        } else if (obj.activitySegment) {
          const seg = obj.activitySegment;
          const tp = String(seg.activityType || '').toUpperCase();
          const dm = Number(seg.distance || 0);
          const c1 = parseLatLng(seg.startLocation);
          const c2 = parseLatLng(seg.endLocation);
          if (!validCoord(c1) || !validCoord(c2) || dm / 1000 > 18000) {
            glitches++;
            continue;
          }
          const km = dm / 1000;
          totalKm += km;
          if (km >= 10) tripsGe10++;
          if (tp.includes('FLY')) flights++;
          else if (tp.includes('TRAIN')) trains++;
          if (tp.includes('MOTOR')) bikeKm += km;
          else if (tp.includes('VEHICLE')) carKm += km;
          pathsAll.push(['', [c1, c2]]);
        }
      }
    } else {
      throw new Error('Unsupported JSON format. Export Google Maps Timeline JSON (semanticSegments).');
    }

    if (!visits.length && !pathsAll.length) {
      throw new Error('No valid GPS visits or paths found in Timeline JSON.');
    }

    if (!visits.length) {
      visits = pathsAll.slice(0, 400).map(p => p[1][0]);
    }

    // Greedy visit hub clustering (~38 km radius)
    const grid = new Map();
    for (const [la, lo] of visits) {
      const k = `${(Math.round(la * 10) / 10).toFixed(1)},${(Math.round(lo * 10) / 10).toFixed(1)}`;
      grid.set(k, (grid.get(k) || 0) + 1);
    }
    const sortedGrid = [...grid.entries()].sort((a, b) => b[1] - a[1]);
    const hubsRaw = [];
    for (const [k, cnt] of sortedGrid) {
      const [la, lo] = k.split(',').map(Number);
      let merged = false;
      for (const h of hubsRaw) {
        if (havKm([la, lo], [h.lat, h.lon]) <= 38) {
          h.count += cnt;
          merged = true;
          break;
        }
      }
      if (!merged) hubsRaw.push({ lat: la, lon: lo, count: cnt });
      if (hubsRaw.length >= 24) break;
    }
    hubsRaw.sort((a, b) => b.count - a.count);
    const topHubs = hubsRaw.slice(0, 8);

    if (onStatus) onStatus('Naming your top cities...');
    const usedNames = new Set();
    await Promise.all(topHubs.map(async (h, i) => {
      let name = await reverseCity(h.lat, h.lon);
      if (usedNames.has(name)) name = `${name.slice(0, 12)} ${i + 1}`;
      usedNames.add(name);
      h.name = name;
    }));

    const home = topHubs[0];
    let hEdges = [];
    for (const [day, pts] of pathsAll) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        if (Math.abs(a[0] - home.lat) <= 0.16 && Math.abs(a[1] - home.lon) <= 0.19 &&
            Math.abs(b[0] - home.lat) <= 0.16 && Math.abs(b[1] - home.lon) <= 0.19) {
          if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) > 0.00008) {
            hEdges.push([day || '2026-01-01', a[0], a[1], b[0], b[1]]);
          }
        }
      }
    }
    if (hEdges.length > 8000) {
      const step = hEdges.length / 8000;
      const slim = [];
      for (let i = 0; i < 8000; i++) slim.push(hEdges[Math.floor(i * step)]);
      hEdges = slim;
    }

    const webSet = new Set();
    const webEdges = [];
    for (const [, pts] of pathsAll) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = [Math.round(pts[i][0] * 1000) / 1000, Math.round(pts[i][1] * 1000) / 1000];
        const b = [Math.round(pts[i + 1][0] * 1000) / 1000, Math.round(pts[i + 1][1] * 1000) / 1000];
        if ((a[0] !== b[0] || a[1] !== b[1]) && havKm(a, b) < 80) {
          const k = (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]))
            ? `${a[0]},${a[1]}|${b[0]},${b[1]}`
            : `${b[0]},${b[1]}|${a[0]},${a[1]}`;
          if (!webSet.has(k)) {
            webSet.add(k);
            webEdges.push([a, b]);
          }
          if (webEdges.length >= 10000) break;
        }
      }
      if (webEdges.length >= 10000) break;
    }

    const lats = topHubs.map(h => h.lat);
    const lons = topHubs.map(h => h.lon);
    const year = dateMin ? dateMin.slice(0, 4) : '2026';
    const second = topHubs[1] || home;

    return {
      stats: {
        year,
        date_start: dateMin,
        date_end: dateMax,
        total_km: Math.round(totalKm),
        pct_earth: Math.max(1, Math.round(totalKm / 40075 * 100)),
        trips: tripsGe10,
        flights,
        trains,
        bike_km: Math.round(bikeKm),
        car_km: Math.round(carKm),
        total_visits: visits.length,
        glitches_removed: glitches,
        home_name: home.name,
        home_visits: home.count,
        top_cities: topHubs.map(h => ({ name: h.name, lat: h.lat, lon: h.lon, visits: h.count })),
        bounds: [Math.min(...lats), Math.max(...lats), Math.min(...lons), Math.max(...lons)],
        default_punchline: `...and yes, ${second.count} of those were ${titleCase(second.name)}`,
      },
      hubs: topHubs,
      home_edges: hEdges,
      web_edges: webEdges,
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

  async function fetchMosaic(latMin, latMax, lonMin, lonMax, z, onProgress) {
    let [x0, y0] = ll2tile(latMax, lonMin, z);
    let [x1, y1] = ll2tile(latMin, lonMax, z);
    while ((x1 - x0 + 1) * (y1 - y0 + 1) > 49 && z > 3) {
      z--;
      [x0, y0] = ll2tile(latMax, lonMin, z);
      [x1, y1] = ll2tile(latMin, lonMax, z);
    }
    const coords = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) coords.push([x, y]);
    }
    const mw = (x1 - x0 + 1) * 256;
    const mh = (y1 - y0 + 1) * 256;
    const canvas = document.createElement('canvas');
    canvas.width = mw;
    canvas.height = mh;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#080e18';
    ctx.fillRect(0, 0, mw, mh);

    let done = 0;
    const conc = 8;
    const queue = coords.slice();
    await Promise.all(Array.from({ length: Math.min(conc, queue.length) }, async () => {
      while (queue.length) {
        const [x, y] = queue.shift();
        const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
        const img = await loadImageCORS(url);
        if (img) ctx.drawImage(img, (x - x0) * 256, (y - y0) * 256, 256, 256);
        done++;
        if (onProgress) onProgress(done / coords.length);
      }
    }));

    // Grade to deep night-blue satellite look
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = 'rgba(4, 10, 26, 0.44)';
    ctx.fillRect(0, 0, mw, mh);
    ctx.restore();
    return { canvas, meta: { z, x0, y0, w: mw, h: mh } };
  }

  let bordersCache = null;
  async function drawBorders(ctx, meta, latMin, latMax, lonMin, lonMax) {
    try {
      if (!bordersCache) {
        const r = await fetch('/assets/countries-50m.json');
        if (!r.ok) return;
        bordersCache = await r.json();
      }
      const tj = bordersCache;
      const [sx, sy] = tj.transform.scale;
      const [tx, ty] = tj.transform.translate;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const paths = [];
      for (const arc of tj.arcs) {
        let ax = 0, ay = 0, hit = false;
        const pts = [];
        for (const [dx, dy] of arc) {
          ax += dx; ay += dy;
          const lon = ax * sx + tx, lat = ay * sy + ty;
          if (lon >= lonMin - 2 && lon <= lonMax + 2 && lat >= latMin - 2 && lat <= latMax + 2) hit = true;
          pts.push(ll2px(lat, lon, meta.z, meta.x0, meta.y0));
        }
        if (hit && pts.length >= 2) paths.push(pts);
      }
      // Glow pass + crisp core pass
      ctx.strokeStyle = 'rgba(130, 210, 255, 0.35)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      for (const pts of paths) {
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.stroke();

      ctx.strokeStyle = 'rgba(220, 240, 255, 0.85)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();
    } catch (_) {}
  }

  function makeHorizonCanvas() {
    const c = document.createElement('canvas');
    c.width = W; c.height = 560;
    const ctx = c.getContext('2d');
    const curveY = 386, sag = 112;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(W, 0);
    for (let x = W; x >= 0; x -= 18) {
      const dx = (x - W * 0.5) / (W * 0.5);
      ctx.lineTo(x, curveY + sag * dx * dx);
    }
    ctx.closePath();
    ctx.fillStyle = '#02050c';
    ctx.fill();

    // Soft atmospheric curved rim glow
    const strokes = [
      { w: 72, col: 'rgba(28, 105, 235, 0.18)' },
      { w: 36, col: 'rgba(56, 165, 255, 0.28)' },
      { w: 14, col: 'rgba(110, 215, 255, 0.55)' },
      { w: 4, col: 'rgba(225, 246, 255, 0.92)' },
    ];
    for (const s of strokes) {
      ctx.beginPath();
      for (let x = 0; x <= W; x += 18) {
        const dx = (x - W * 0.5) / (W * 0.5);
        const y = curveY + sag * dx * dx;
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = s.col;
      ctx.lineWidth = s.w;
      ctx.stroke();
    }

    // Deterministic stars above horizon
    let seed = 77;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    for (let i = 0; i < 90; i++) {
      const sx = rand() * W;
      const sy = rand() * 470;
      const dx = (sx - W * 0.5) / (W * 0.5);
      if (sy < 362 + sag * dx * dx) {
        ctx.fillStyle = 'rgba(235, 242, 255, 0.78)';
        ctx.beginPath();
        ctx.arc(sx, sy, 0.9 + rand() * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return c;
  }

  function makeVignetteCanvas() {
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, H * 0.62, 0, H);
    g.addColorStop(0, 'rgba(3, 6, 12, 0)');
    g.addColorStop(1, 'rgba(3, 6, 12, 0.92)');
    ctx.fillStyle = g;
    ctx.fillRect(0, H * 0.62, W, H * 0.38);
    return c;
  }

  function makeCam(cx, cy, vw, mw, mh, tilt) {
    vw = Math.min(vw, (mh * 0.96) * (W / MHS));
    const vh = vw * (MHS / W);
    const thw = Math.min(mw * 0.495, vw * 0.5 * (1 + tilt));
    const bhw = Math.min(mw * 0.495, vw * 0.5 * 0.88);
    const hh = vh * 0.5;
    cx = Math.max(thw, Math.min(mw - thw, cx));
    cy = Math.max(hh, Math.min(mh - hh, cy));
    const topY = cy - hh;
    return {
      cx, cy, vw, vh, thw, bhw, hh, topY,
      proj(sx, sy) {
        const t = (sy - topY) / vh;
        if (t < -0.25 || t > 1.35) return null;
        const denom = thw * (1 - t) + t * bhw;
        if (denom <= 1e-4) return null;
        const v = (t * bhw) / denom;
        const hw = 1 / ((1 - v) / thw + v / bhw);
        const dx = W * 0.5 + ((sx - cx) / hw) * (W * 0.5);
        const dy = MTY + v * MHS;
        return [dx, dy];
      }
    };
  }

  function drawPerspMap(ctx, src, cam) {
    const strips = 84;
    const dh = MHS / strips;
    for (let i = 0; i < strips; i++) {
      const v0 = i / strips, v1 = (i + 1) / strips;
      const vm = (v0 + v1) * 0.5;
      const t0 = (v0 / cam.bhw) / ((1 - v0) / cam.thw + v0 / cam.bhw);
      const t1 = (v1 / cam.bhw) / ((1 - v1) / cam.thw + v1 / cam.bhw);
      const hw = 1 / ((1 - vm) / cam.thw + vm / cam.bhw);
      const sy0 = Math.max(0, cam.topY + t0 * cam.vh);
      const sh = Math.max(0.5, (t1 - t0) * cam.vh);
      const sx0 = Math.max(0, cam.cx - hw);
      const sw = Math.min(src.width - sx0, hw * 2);
      if (sw > 0 && sy0 < src.height) {
        ctx.drawImage(src, sx0, sy0, sw, Math.min(sh, src.height - sy0), 0, MTY + v0 * MHS, W, dh + 1.2);
      }
    }
  }

  function drawText3D(ctx, x, y, text, font, fill, stroke, depth, align, baseline) {
    ctx.font = font;
    ctx.textAlign = align || 'center';
    ctx.textBaseline = baseline || 'middle';
    ctx.lineJoin = 'round';
    for (let k = depth; k > 0; k--) {
      ctx.lineWidth = stroke * 2;
      ctx.strokeStyle = 'rgba(6, 10, 18, 0.72)';
      ctx.strokeText(text, x + k, y + k * 1.3);
      ctx.fillStyle = 'rgba(8, 12, 22, 0.75)';
      ctx.fillText(text, x + k, y + k * 1.3);
    }
    ctx.lineWidth = stroke * 2;
    ctx.strokeStyle = 'rgba(8, 12, 22, 0.94)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = fill;
    ctx.fillText(text, x, y);
  }

  function drawPill(ctx, cx, cy, text, bg, fg, fontSize) {
    ctx.save();
    ctx.font = `800 ${fontSize}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    const pw = tw + 64, ph = Math.max(fontSize + 34, 62), r = ph / 2;
    const x0 = cx - pw / 2, y0 = cy - ph / 2;
    const roundRect = (x, y, w, h, rad) => {
      ctx.beginPath();
      ctx.moveTo(x + rad, y);
      ctx.arcTo(x + w, y, x + w, y + h, rad);
      ctx.arcTo(x + w, y + h, x, y + h, rad);
      ctx.arcTo(x, y + h, x, y, rad);
      ctx.arcTo(x, y, x + w, y, rad);
      ctx.closePath();
    };
    roundRect(x0, y0 + 5, pw, ph, r);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.fill();
    roundRect(x0, y0, pw, ph, r);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.fillText(text, cx, cy + 1);
    ctx.restore();
  }

  function drawHero(ctx, kmVal, label) {
    ctx.save();
    ctx.font = `700 28px ${FONT}`;
    ctx.fillStyle = 'rgba(238, 244, 255, 0.92)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, W * 0.5, 98);

    const numTxt = Math.round(kmVal).toLocaleString();
    const unitTxt = ' km';
    const nf = `900 118px ${FONT}`;
    const uf = `800 50px ${FONT}`;
    ctx.font = nf; const wn = ctx.measureText(numTxt).width;
    ctx.font = uf; const wu = ctx.measureText(unitTxt).width;
    const xs = W * 0.5 - (wn + wu) * 0.5;
    drawText3D(ctx, xs, 242, numTxt, nf, '#ffffff', 4, 5, 'left', 'alphabetic');
    drawText3D(ctx, xs + wn, 240, unitTxt, uf, '#ebf2ff', 3, 4, 'left', 'alphabetic');
    ctx.restore();
  }

  function drawPreviewWatermark(ctx) {
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    ctx.rotate(-Math.PI / 6);
    ctx.font = `900 44px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    for (let y = -520; y <= 520; y += 260) {
      ctx.fillText('PREVIEW · PAY ₹99 TO UNLOCK', 0, y);
    }
    ctx.restore();
    drawPill(ctx, W * 0.5, 1810, 'WATERMARKED PREVIEW · PAY TO EXPORT CLEAN HD', 'rgba(255, 224, 77, 0.95)', '#121004', 22);
  }

  // Offline Web Audio synthesizer (matches punjabi_fast 140 BPM & cinematic pulse)
  async function renderAudioBuffer(duration, style) {
    if (style === 'none') return null;
    const AudioCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AudioCtx) return null;
    const sr = 24000;
    const dur = Math.max(10, Math.min(65, duration));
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
        const t0 = b * bar;
        const ch = chords[b % chords.length];
        for (const m of ch) {
          const osc = octx.createOscillator();
          const g = octx.createGain();
          osc.type = 'sine';
          osc.frequency.value = noteHz(m);
          g.gain.setValueAtTime(0.001, t0);
          g.gain.linearRampToValueAtTime(0.08, t0 + bar * 0.45);
          g.gain.linearRampToValueAtTime(0.001, t0 + bar);
          osc.connect(g).connect(master);
          osc.start(t0); osc.stop(t0 + bar);
        }
        for (let k = 0; k < 8; k++) {
          const tk = t0 + k * (bar / 8);
          if (tk >= dur) break;
          const osc = octx.createOscillator();
          const g = octx.createGain();
          osc.type = 'triangle';
          osc.frequency.value = noteHz(ch[k % ch.length] + 12);
          g.gain.setValueAtTime(0.11, tk);
          g.gain.exponentialRampToValueAtTime(0.001, tk + 0.24);
          osc.connect(g).connect(master);
          osc.start(tk); osc.stop(tk + 0.25);
        }
        for (const k of [0, 2]) {
          const tk = t0 + k * 0.5;
          if (tk >= dur) break;
          const osc = octx.createOscillator();
          const g = octx.createGain();
          osc.frequency.setValueAtTime(140, tk);
          osc.frequency.exponentialRampToValueAtTime(48, tk + 0.14);
          g.gain.setValueAtTime(0.32, tk);
          g.gain.exponentialRampToValueAtTime(0.001, tk + 0.28);
          osc.connect(g).connect(master);
          osc.start(tk); osc.stop(tk + 0.3);
        }
      }
    } else {
      // 140 BPM Punjabi Dhol + Tumbi + Sub
      const bpm = 140, beat = 60 / bpm, step = beat / 4;
      const sw = st => st * step + (st % 2 === 1 ? step * 0.14 : 0);
      const riffA = [[0,62],[1,62],[2,66],[3,67],[4,69],[6,67],[7,66],[8,62],[10,69],[11,70],[12,69],[13,67],[14,66],[15,64]];
      const riffB = [[0,74],[2,72],[3,70],[4,69],[6,70],[7,69],[8,67],[10,66],[11,67],[12,69],[14,66],[15,62]];

      const kick = (t, acc) => {
        if (t >= dur) return;
        const osc = octx.createOscillator();
        const g = octx.createGain();
        osc.frequency.setValueAtTime(165, t);
        osc.frequency.exponentialRampToValueAtTime(52, t + 0.12);
        g.gain.setValueAtTime(0.45 * acc, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(g).connect(master);
        osc.start(t); osc.stop(t + 0.26);
      };
      const tilli = (t, acc, pitch) => {
        if (t >= dur) return;
        const osc = octx.createOscillator();
        const g = octx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(640 * pitch, t);
        osc.frequency.exponentialRampToValueAtTime(380 * pitch, t + 0.05);
        g.gain.setValueAtTime(0.18 * acc, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
        osc.connect(g).connect(master);
        osc.start(t); osc.stop(t + 0.1);
      };
      const tumbi = (t, midi, gAmt) => {
        if (t >= dur) return;
        const osc = octx.createOscillator();
        const g = octx.createGain();
        osc.type = 'sawtooth';
        const filt = octx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.value = 1800;
        osc.frequency.value = noteHz(midi);
        g.gain.setValueAtTime(gAmt, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.17);
        osc.connect(filt).connect(g).connect(master);
        osc.start(t); osc.stop(t + 0.19);
      };

      const bars = Math.ceil(dur / (beat * 4));
      for (let bar = 0; bar < bars; bar++) {
        const bt = bar * beat * 4;
        if (bt >= dur - 0.5) break;
        const hi = bar >= 2;
        if (bar === 1 || bar === Math.max(3, bars - 6)) {
          [0,2,4,6,8,9,10,11,12,13,14,15].forEach((st, k) => {
            tilli(bt + st * step, 0.4 + 0.6 * (k / 12), 0.9 + 0.3 * (k / 12));
          });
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

  class MapReelEngine {
    constructor(canvas, parsed, options) {
      this.canvas = canvas;
      this.canvas.width = W;
      this.canvas.height = H;
      this.ctx = canvas.getContext('2d');
      this.parsed = parsed;
      this.dur = Math.max(15, Math.min(60, Number(options.duration || 45)));
      this.music = options.music || 'punjabi_fast';
      this.punchline = options.punchline || parsed.stats.default_punchline;
      this.totalF = Math.floor(FPS * this.dur);
      this.localF = parsed.home_edges.length >= 20 ? Math.floor(this.totalF * 0.28) : 0;
      this.finaleF = Math.floor(this.totalF * 0.84);
      this.hor = makeHorizonCanvas();
      this.vig = makeVignetteCanvas();
      this.lastTraceIdx = 0;
      this.rafId = null;
      this.audioBuf = null;
    }

    async prepare(onStatus) {
      const st = this.parsed.stats;
      const hubs = this.parsed.hubs;
      const home = hubs[0];

      if (onStatus) onStatus('Loading home satellite map...');
      const hRes = await fetchMosaic(home.lat - 0.16, home.lat + 0.16, home.lon - 0.19, home.lon + 0.19, 12);
      this.hBase = hRes.canvas;
      this.hMeta = hRes.meta;

      this.trailCanvas = document.createElement('canvas');
      this.trailCanvas.width = this.hMeta.w;
      this.trailCanvas.height = this.hMeta.h;
      this.trailCtx = this.trailCanvas.getContext('2d');
      this.trailCtx.drawImage(this.hBase, 0, 0);
      this.pxH = this.parsed.home_edges.map(([d, la1, lo1, la2, lo2]) => [
        d,
        ll2px(la1, lo1, this.hMeta.z, this.hMeta.x0, this.hMeta.y0),
        ll2px(la2, lo2, this.hMeta.z, this.hMeta.x0, this.hMeta.y0),
      ]);

      if (onStatus) onStatus('Loading wide satellite tour & borders...');
      const [la0, la1, lo0, lo1] = st.bounds;
      const span = Math.max(la1 - la0, lo1 - lo0, 1.5);
      const pad = Math.max(1.0, span * 0.28);
      const zWide = span < 6 ? 8 : (span < 12 ? 7 : (span < 26 ? 6 : 5));
      const wRes = await fetchMosaic(la0 - pad, la1 + pad, lo0 - pad, lo1 + pad, zWide);
      this.wCanvas = wRes.canvas;
      this.wMeta = wRes.meta;
      const wCtx = this.wCanvas.getContext('2d');
      await drawBorders(wCtx, this.wMeta, la0 - pad, la1 + pad, lo0 - pad, lo1 + pad);

      // Bake glowing GPS web onto wide map
      if (this.parsed.web_edges.length) {
        wCtx.save();
        wCtx.lineCap = 'round';
        wCtx.strokeStyle = 'rgba(255, 196, 98, 0.28)';
        wCtx.lineWidth = 6;
        wCtx.beginPath();
        for (const [a, b] of this.parsed.web_edges) {
          const p1 = ll2px(a[0], a[1], this.wMeta.z, this.wMeta.x0, this.wMeta.y0);
          const p2 = ll2px(b[0], b[1], this.wMeta.z, this.wMeta.x0, this.wMeta.y0);
          wCtx.moveTo(p1[0], p1[1]); wCtx.lineTo(p2[0], p2[1]);
        }
        wCtx.stroke();
        wCtx.strokeStyle = 'rgba(255, 232, 165, 0.85)';
        wCtx.lineWidth = 2;
        wCtx.stroke();
        wCtx.restore();
      }

      // Precompute hub pixel positions & curved arcs
      this.hpx = hubs.map(h => ll2px(h.lat, h.lon, this.wMeta.z, this.wMeta.x0, this.wMeta.y0));
      this.midX = this.hpx.reduce((s, p) => s + p[0], 0) / this.hpx.length;
      this.midY = this.hpx.reduce((s, p) => s + p[1], 0) / this.hpx.length;
      const xs = this.hpx.map(p => p[0]);
      this.wideVw = Math.max(720, Math.min(this.wMeta.w * 0.92, (Math.max(...xs) - Math.min(...xs)) * 1.38 + 260));
      this.tourHubs = hubs.length > 1 ? hubs.slice(1) : hubs;
      this.arcs = [];
      const hp0 = this.hpx[0];
      for (let i = 1; i < this.hpx.length; i++) {
        const hp = this.hpx[i];
        const mx = (hp0[0] + hp[0]) * 0.5, my = (hp0[1] + hp[1]) * 0.5;
        const dx = hp[0] - hp0[0], dy = hp[1] - hp0[1];
        const bend = i % 2 === 0 ? 0.14 : -0.14;
        const cx = mx - dy * bend, cy = my + dx * bend;
        const pts = [];
        for (let k = 0; k <= 48; k++) {
          const t = k / 48, it = 1 - t;
          pts.push([
            it * it * hp0[0] + 2 * it * t * cx + t * t * hp[0],
            it * it * hp0[1] + 2 * it * t * cy + t * t * hp[1],
          ]);
        }
        this.arcs.push([pts, PALETTE[(i - 1) % PALETTE.length]]);
      }

      if (onStatus) onStatus('Synthesizing beat soundtrack...');
      this.audioBuf = await renderAudioBuffer(this.dur, this.music);
    }

    resetTrace() {
      if (this.trailCtx && this.hBase) {
        this.trailCtx.drawImage(this.hBase, 0, 0);
        this.lastTraceIdx = 0;
      }
    }

    renderFrame(fi, watermark) {
      fi = Math.max(0, Math.min(this.totalF - 1, fi | 0));
      const ctx = this.ctx;
      const st = this.parsed.stats;
      const hubs = this.parsed.hubs;

      ctx.fillStyle = '#02050c';
      ctx.fillRect(0, 0, W, H);

      if (fi < this.localF && this.pxH.length) {
        const u = Math.max(0, Math.min(1, fi / Math.max(1, this.localF - 1)));
        const cur = Math.max(0, Math.min(this.pxH.length, Math.floor(u * this.pxH.length)));
        if (cur < this.lastTraceIdx) this.resetTrace();
        const sparks = [];
        for (let k = this.lastTraceIdx; k < cur; k++) {
          const [, p1, p2] = this.pxH[k];
          this.trailCtx.strokeStyle = k < this.pxH.length * 0.4 ? '#26e0ff' : (k < this.pxH.length * 0.75 ? '#44ffc6' : '#ffd456');
          this.trailCtx.lineWidth = 2.4;
          this.trailCtx.beginPath();
          this.trailCtx.moveTo(p1[0], p1[1]);
          this.trailCtx.lineTo(p2[0], p2[1]);
          this.trailCtx.stroke();
          if (k >= cur - 16) sparks.push(p2);
        }
        this.lastTraceIdx = cur;
        const vw = 640 + 360 * easeIO(u);
        const cam = makeCam(this.hMeta.w * 0.5, this.hMeta.h * 0.5, vw, this.hMeta.w, this.hMeta.h, 0.34);
        drawPerspMap(ctx, this.trailCanvas, cam);
        ctx.drawImage(this.vig, 0, 0);
        // Spark glow
        ctx.save();
        for (const p of sparks) {
          const sp = cam.proj(p[0], p[1]);
          if (sp) {
            ctx.shadowColor = '#ffffff';
            ctx.shadowBlur = 18;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.beginPath();
            ctx.arc(sp[0], sp[1], 5.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
        ctx.drawImage(this.hor, 0, 0);
        drawHero(ctx, st.total_km * 0.35 * u, `${hubs[0].name} · LIVE TRACE`);
        const cday = this.pxH[Math.max(0, Math.min(cur, this.pxH.length - 1))][0];
        drawPill(ctx, W * 0.5, 1690, `${cday}  ·  ${cur.toLocaleString()} / ${this.pxH.length.toLocaleString()} PATHS`, 'rgba(10, 16, 30, 0.92)', '#42ffd2', 24);
      } else {
        const tourN = Math.max(1, this.finaleF - this.localF);
        const isFin = fi >= this.finaleF;
        const uT = (fi - this.localF) / tourN;
        let cx, cy, vw, tilt, activeI, kmNow;
        if (isFin) {
          cx = this.midX; cy = this.midY; vw = this.wideVw; tilt = 0.52;
          activeI = this.tourHubs.length - 1;
          kmNow = st.total_km;
        } else {
          const segF = uT * this.tourHubs.length;
          activeI = Math.min(this.tourHubs.length - 1, Math.floor(segF));
          const lu = segF - activeI;
          const target = hubs.length > 1 ? this.hpx[activeI + 1] : this.hpx[0];
          const zc = Math.sin(lu * Math.PI);
          cx = this.midX + (target[0] - this.midX) * (zc ** 0.7);
          cy = this.midY + (target[1] - this.midY) * (zc ** 0.7);
          vw = this.wideVw - (this.wideVw - Math.max(420, this.wideVw * 0.44)) * (zc ** 0.85);
          tilt = 0.50 - 0.18 * zc;
          kmNow = st.total_km * (0.35 + 0.65 * uT);
        }

        const cam = makeCam(cx, cy, vw, this.wMeta.w, this.wMeta.h, tilt);
        drawPerspMap(ctx, this.wCanvas, cam);
        ctx.drawImage(this.vig, 0, 0);

        // Glowing curved arcs
        for (let ai = 0; ai < this.arcs.length; ai++) {
          if (!isFin && ai > activeI) continue;
          const [pts, col] = this.arcs[ai];
          const pArc = (isFin || ai < activeI) ? 1.0 : Math.min(1.0, ((uT * this.tourHubs.length) - activeI) * 1.6);
          const cnt = Math.max(2, Math.floor(pArc * pts.length));
          const spts = [];
          for (let k = 0; k < cnt; k++) {
            const p = cam.proj(pts[k][0], pts[k][1]);
            if (p) spts.push(p);
          }
          if (spts.length >= 2) {
            ctx.save();
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.shadowColor = `rgb(${col[0]},${col[1]},${col[2]})`;
            ctx.shadowBlur = 18;
            ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.92)`;
            ctx.lineWidth = 6.5;
            ctx.beginPath();
            ctx.moveTo(spts[0][0], spts[0][1]);
            for (let k = 1; k < spts.length; k++) ctx.lineTo(spts[k][0], spts[k][1]);
            ctx.stroke();
            ctx.shadowBlur = 0;
            ctx.strokeStyle = 'rgba(255,255,255,0.95)';
            ctx.lineWidth = 2.2;
            ctx.stroke();
            ctx.restore();
          }
        }

        ctx.drawImage(this.hor, 0, 0);
        drawHero(ctx, kmNow, `TRAVELLED IN ${st.year}`);

        // City pins & labels
        for (let hi = 0; hi < hubs.length; hi++) {
          if (!isFin && hi > activeI + 1) continue;
          const sp = cam.proj(this.hpx[hi][0], this.hpx[hi][1]);
          if (!sp) continue;
          const [sx, sy] = sp;
          if (sx < -60 || sx > W + 60 || sy < 325 || sy > H - 220) continue;
          const col = hi === 0 ? [0, 240, 255] : PALETTE[(hi - 1) % PALETTE.length];
          const r = (!isFin && hi === activeI + 1) ? 14 : 10;
          ctx.save();
          ctx.strokeStyle = `rgba(${col[0]},${col[1]},${col[2]},0.75)`;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.ellipse(sx, sy, r * 2.2, r, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;
          ctx.strokeStyle = '#fff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(sx, sy, r, 0, Math.PI * 2);
          ctx.fill(); ctx.stroke();
          ctx.restore();
          drawText3D(ctx, Math.max(96, Math.min(W - 96, sx)), sy - 34, hubs[hi].name, `900 27px ${FONT}`, '#fff', 4, 3);
        }

        if (isFin) {
          const statRows = [
            [215, String(st.trips), 'trips', '#ff5c9e'],
            [515, String(st.flights > 0 ? st.flights : st.trains), st.flights > 0 ? 'flights' : 'train rides', '#42e0ff'],
            [840, `${st.pct_earth}%`, 'around the Earth', '#ffe04d'],
          ];
          for (const [scx, num, lbl, col] of statRows) {
            drawText3D(ctx, scx, 1525, num, `900 74px ${FONT}`, col, 5, 4);
            ctx.save();
            ctx.font = `600 25px ${FONT}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.lineWidth = 6;
            ctx.strokeStyle = 'rgba(6,10,18,0.88)';
            ctx.strokeText(lbl, scx, 1582);
            ctx.fillStyle = '#f8faff';
            ctx.fillText(lbl, scx, 1582);
            ctx.restore();
          }
          drawPill(ctx, W * 0.5, 1690, this.punchline, 'rgba(255,255,255,0.98)', '#121620', 28);
        } else {
          const curH = this.tourHubs[activeI];
          const col = PALETTE[activeI % PALETTE.length];
          drawPill(ctx, W * 0.5, 1690, `${curH.name}  ·  ${curH.count} VISITS`, 'rgba(10,16,30,0.92)', `rgb(${col[0]},${col[1]},${col[2]})`, 24);
        }
      }

      if (watermark) drawPreviewWatermark(ctx);
    }

    startPreviewLoop() {
      this.stopPreview();
      this.resetTrace();
      const t0 = performance.now();
      const step = () => {
        const elapsed = Math.max(0, (performance.now() - t0) / 1000) % this.dur;
        const fi = Math.max(0, Math.min(this.totalF - 1, Math.floor(elapsed * FPS)));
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
      this.resetTrace();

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
      const recOpts = { videoBitsPerSecond: 6_000_000 };
      if (mimeType) recOpts.mimeType = mimeType;
      let rec;
      try {
        rec = new MediaRecorder(stream, recOpts);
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
              const fi = Math.max(0, Math.min(this.totalF - 1, Math.floor((elapsed / 1000) * FPS)));
              this.renderFrame(fi, false);
              if (onProgress) onProgress(Math.min(99, Math.round((elapsed / totalMs) * 100)));
              if (elapsed >= totalMs) return resolve();
              requestAnimationFrame(tick);
            } catch (err) {
              reject(err);
            }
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

  global.MapReel = { parseTimeline, MapReelEngine };
})(window);
