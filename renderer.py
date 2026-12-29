import gc
import json
import math
import os
import subprocess
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

W, H, FPS = 1080, 1920, 24
GW, GH = W // 2, H // 2
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BORDERS_PATH = os.path.join(BASE_DIR, "assets", "countries-50m.json")


def hav_km(a, b):
    r = 6371.0
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = math.radians(b[0] - a[0]), math.radians(b[1] - a[1])
    x = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(math.sqrt(min(1.0, x)))


def parse_latlng(val):
    if isinstance(val, str):
        s = val.strip()
        if s.lower().startswith("geo:"):
            s = s[4:]
        parts = s.split(";", 1)[0].replace("°", "").split(",")
        if len(parts) == 2:
            try:
                return float(parts[0].strip()), float(parts[1].strip())
            except ValueError:
                return None
    elif isinstance(val, dict):
        if isinstance(val.get("latLng"), str):
            return parse_latlng(val["latLng"])
        if "latitudeE7" in val and "longitudeE7" in val:
            return val["latitudeE7"] / 1e7, val["longitudeE7"] / 1e7
        if "lat" in val and "lng" in val:
            return float(val["lat"]), float(val["lng"])
    return None


def valid_coord(ll):
    if not ll:
        return False
    la, lo = ll
    return -80.0 <= la <= 80.0 and -180.0 <= lo <= 180.0 and not (abs(la) < 0.5 and abs(lo) < 0.5)


def reverse_city(lat, lon, sess):
    try:
        r = sess.get(
            f"https://nominatim.openstreetmap.org/reverse?lat={lat:.4f}&lon={lon:.4f}&format=json&zoom=10",
            timeout=5,
        )
        if r.status_code == 200:
            addr = r.json().get("address", {})
            for k in ("city", "town", "state_district", "county", "village", "state"):
                if addr.get(k):
                    return str(addr[k]).upper()[:16]
    except Exception:
        pass
    return f"{lat:.1f}N,{lon:.1f}E"


def parse_timeline(json_path: str, geocode: bool = True):
    """Parse Google Timeline JSON (Android semanticSegments, iOS array, or legacy timelineObjects)."""
    with open(json_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    total_km = 0.0
    trips_ge10 = 0
    flights = 0
    trains = 0
    bike_km = 0.0
    car_km = 0.0
    glitches = 0
    visits = []
    paths_all = []
    dates = []

    segs = data if isinstance(data, list) else (data.get("semanticSegments") if isinstance(data, dict) else None)

    if isinstance(segs, list):
        for s in segs:
            if not isinstance(s, dict):
                continue
            st = s.get("startTime", "")
            day = st[:10] if len(st) >= 10 else ""
            if day:
                dates.append(day)
            if "visit" in s:
                try:
                    ll = parse_latlng(s["visit"]["topCandidate"]["placeLocation"])
                    if valid_coord(ll):
                        visits.append(ll)
                except Exception:
                    pass
            elif "activity" in s:
                a = s["activity"]
                tp = str(a.get("topCandidate", {}).get("type", "")).upper()
                dm = float(a.get("distanceMeters", 0) or 0)
                c1 = parse_latlng(a.get("start"))
                c2 = parse_latlng(a.get("end"))
                if not valid_coord(c1) or not valid_coord(c2) or dm / 1000.0 > 18000:
                    glitches += 1
                    continue
                km = dm / 1000.0
                total_km += km
                if km >= 10:
                    trips_ge10 += 1
                if "FLY" in tp:
                    flights += 1
                elif "TRAIN" in tp:
                    trains += 1
                if "MOTOR" in tp or "BIKE" in tp:
                    bike_km += km
                elif "VEHICLE" in tp or "DRIVE" in tp or "CAR" in tp:
                    car_km += km
            elif "timelinePath" in s:
                pts = []
                for pt in s["timelinePath"]:
                    ll = parse_latlng(pt.get("point"))
                    if valid_coord(ll):
                        pts.append((round(ll[0], 5), round(ll[1], 5)))
                if len(pts) >= 2:
                    paths_all.append((day, pts))
    elif isinstance(data, dict) and "timelineObjects" in data:
        for obj in data["timelineObjects"]:
            if "placeVisit" in obj:
                loc = obj["placeVisit"].get("location", {})
                ll = parse_latlng(loc)
                if valid_coord(ll):
                    visits.append(ll)
            elif "activitySegment" in obj:
                seg = obj["activitySegment"]
                tp = str(seg.get("activityType", "")).upper()
                dm = float(seg.get("distance", 0) or 0)
                c1 = parse_latlng(seg.get("startLocation"))
                c2 = parse_latlng(seg.get("endLocation"))
                if not valid_coord(c1) or not valid_coord(c2) or dm / 1000.0 > 18000:
                    glitches += 1
                    continue
                km = dm / 1000.0
                total_km += km
                if km >= 10:
                    trips_ge10 += 1
                if "FLY" in tp:
                    flights += 1
                elif "TRAIN" in tp:
                    trains += 1
                if "MOTOR" in tp:
                    bike_km += km
                elif "VEHICLE" in tp:
                    car_km += km
                paths_all.append(("", [c1, c2]))
    else:
        raise ValueError("Unsupported JSON format. Export Google Maps Timeline JSON (semanticSegments).")

    if not visits and not paths_all:
        raise ValueError("No valid GPS visits or paths found in Timeline JSON.")

    # Greedy visit hub clustering (~35km radius)
    hubs_raw = []
    if not visits:
        visits = [p[0] for _, p in paths_all[:400]]
    grid = Counter((round(la, 1), round(lo, 1)) for la, lo in visits)
    for (la, lo), cnt in grid.most_common():
        merged = False
        for h in hubs_raw:
            if hav_km((la, lo), (h["lat"], h["lon"])) <= 38.0:
                h["count"] += cnt
                merged = True
                break
        if not merged:
            hubs_raw.append({"lat": la, "lon": lo, "count": cnt})
        if len(hubs_raw) >= 24:
            break
    hubs_raw.sort(key=lambda h: -h["count"])
    top_hubs = hubs_raw[:8]

    # Resolve names for top hubs (respect Nominatim rate politely with small cache)
    sess = requests.Session()
    sess.headers.update({"User-Agent": "MapReelStudio/1.0"})
    used_names = set()
    for i, h in enumerate(top_hubs):
        name = reverse_city(h["lat"], h["lon"], sess) if geocode else f"HUB {i+1}"
        if name in used_names:
            name = f"{name[:12]} {i+1}"
        used_names.add(name)
        h["name"] = name
        if geocode and i < len(top_hubs) - 1:
            time.sleep(0.15)

    home = top_hubs[0]
    # Extract local home edges for live line-by-line trace (~0.18 deg box around home)
    h_edges = []
    for day, pts in paths_all:
        for i in range(len(pts) - 1):
            a, b = pts[i], pts[i + 1]
            if (abs(a[0] - home["lat"]) <= 0.16 and abs(a[1] - home["lon"]) <= 0.19
                    and abs(b[0] - home["lat"]) <= 0.16 and abs(b[1] - home["lon"]) <= 0.19):
                if abs(a[0] - b[0]) + abs(a[1] - b[1]) > 0.00008:
                    h_edges.append([day or "2026-01-01", a[0], a[1], b[0], b[1]])
    # Cap ultra-huge home edge lists to keep render fast on CPU
    if len(h_edges) > 12000:
        step = len(h_edges) / 12000.0
        h_edges = [h_edges[int(i * step)] for i in range(12000)]

    # Build wide web edges (unique rounded 0.003 deg)
    web_edges = set()
    lats, lons = [h["lat"] for h in top_hubs], [h["lon"] for h in top_hubs]
    for _, pts in paths_all:
        for i in range(len(pts) - 1):
            a, b = (round(pts[i][0], 3), round(pts[i][1], 3)), (round(pts[i+1][0], 3), round(pts[i+1][1], 3))
            if a != b and hav_km(a, b) < 80:
                web_edges.add((a, b) if a < b else (b, a))
            if len(web_edges) >= 14000:
                break

    year = (min(dates)[:4] if dates else "2026")
    # Default fun punchline matching viral reel!
    second = top_hubs[1] if len(top_hubs) > 1 else home
    punch = f"...and yes, {second['count']} of those were {second['name'].title()}"

    stats = {
        "year": year,
        "date_start": min(dates) if dates else "",
        "date_end": max(dates) if dates else "",
        "total_km": int(round(total_km)),
        "pct_earth": max(1, int(round(total_km / 40075.0 * 100.0))),
        "trips": trips_ge10,
        "flights": flights,
        "trains": trains,
        "bike_km": int(round(bike_km)),
        "car_km": int(round(car_km)),
        "total_visits": len(visits),
        "glitches_removed": glitches,
        "home_name": home["name"],
        "home_visits": home["count"],
        "top_cities": [{"name": h["name"], "lat": h["lat"], "lon": h["lon"], "visits": h["count"]} for h in top_hubs],
        "bounds": [min(lats), max(lats), min(lons), max(lons)],
        "default_punchline": punch,
        "local_edges_count": len(h_edges),
        "web_edges_count": len(web_edges),
    }
    return {
        "stats": stats,
        "hubs": top_hubs,
        "home_edges": h_edges,
        "web_edges": [[list(a), list(b)] for a, b in list(web_edges)[:14000]],
    }


def _ll2tile(lat, lon, z):
    n = 2 ** z
    x = int((lon + 180.0) / 360.0 * n)
    lr = math.radians(max(-85.0, min(85.0, lat)))
    y = int((1.0 - math.asinh(math.tan(lr)) / math.pi) / 2.0 * n)
    return x, y


def _ll2px(lat, lon, z, x0, y0, sc=1.0):
    n = 2 ** z
    x = ((lon + 180.0) / 360.0 * n * 256.0 - x0 * 256.0) * sc
    lr = math.radians(max(-85.0, min(85.0, lat)))
    y = ((1.0 - math.asinh(math.tan(lr)) / math.pi) / 2.0 * n * 256.0 - y0 * 256.0) * sc
    return (x, y)


def _fetch_mosaic(lat_min, lat_max, lon_min, lon_max, z, cache_dir):
    os.makedirs(cache_dir, exist_ok=True)
    x0, y0 = _ll2tile(lat_max, lon_min, z)
    x1, y1 = _ll2tile(lat_min, lon_max, z)
    # Guard tile explosion on huge global spans
    while (x1 - x0 + 1) * (y1 - y0 + 1) > 49 and z > 3:
        z -= 1
        x0, y0 = _ll2tile(lat_max, lon_min, z)
        x1, y1 = _ll2tile(lat_min, lon_max, z)
    coords = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    sess = requests.Session()
    sess.headers.update({"User-Agent": "MapReelStudio/1.0"})

    def dl(xy):
        x, y = xy
        p = os.path.join(cache_dir, f"{z}_{x}_{y}.jpg")
        if os.path.exists(p) and os.path.getsize(p) > 200:
            return (x, y, p)
        url = f"https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
        for _ in range(2):
            try:
                r = sess.get(url, timeout=8)
                if r.status_code == 200 and len(r.content) > 200:
                    with open(p, "wb") as f:
                        f.write(r.content)
                    return (x, y, p)
            except Exception:
                pass
        return (x, y, None)

    with ThreadPoolExecutor(max_workers=10) as ex:
        res = list(ex.map(dl, coords))

    mw, mh = (x1 - x0 + 1) * 256, (y1 - y0 + 1) * 256
    im = Image.new("RGB", (mw, mh), (8, 14, 24))
    for x, y, p in res:
        if p:
            try:
                im.paste(Image.open(p).convert("RGB"), ((x - x0) * 256, (y - y0) * 256))
            except Exception:
                pass
    im = ImageEnhance.Contrast(im).enhance(1.18)
    arr = np.array(im, dtype=np.float32) * 0.56
    arr[:, :, 2] = np.clip(arr[:, :, 2] * 1.12 + 5, 0, 255)
    return Image.fromarray(arr.astype(np.uint8)), {"z": z, "x0": x0, "y0": y0, "w": mw, "h": mh}


def _draw_borders(img, meta, lat_min, lat_max, lon_min, lon_max):
    if not os.path.exists(BORDERS_PATH):
        return img
    try:
        tj = json.load(open(BORDERS_PATH))
        sx, sy = tj["transform"]["scale"]
        tx, ty = tj["transform"]["translate"]
        bm = Image.new("L", (meta["w"], meta["h"]), 0)
        bd = ImageDraw.Draw(bm)
        for arc in tj["arcs"]:
            pts, ax, ay, hit = [], 0, 0, False
            for dx, dy in arc:
                ax += dx; ay += dy
                lon, lat = ax * sx + tx, ay * sy + ty
                if lon_min - 2 <= lon <= lon_max + 2 and lat_min - 2 <= lat <= lat_max + 2:
                    hit = True
                pts.append(_ll2px(lat, lon, meta["z"], meta["x0"], meta["y0"]))
            if hit and len(pts) >= 2:
                bd.line(pts, fill=255, width=3)
        gw = (np.array(bm.filter(ImageFilter.GaussianBlur(5.0)), dtype=np.float32) / 255.0 * 0.45
              + np.array(bm, dtype=np.float32) / 255.0 * 0.9)
        arr = np.array(img, dtype=np.float32)
        arr[:, :, 0] = np.clip(arr[:, :, 0] + gw * 212, 0, 255)
        arr[:, :, 1] = np.clip(arr[:, :, 1] + gw * 232, 0, 255)
        arr[:, :, 2] = np.clip(arr[:, :, 2] + gw * 255, 0, 255)
        return Image.fromarray(arr.astype(np.uint8))
    except Exception:
        return img


def _load_font(sz, weight=800):
    candidates = [
        "/system/fonts/Roboto-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ]
    for p in candidates:
        if os.path.exists(p):
            f = ImageFont.truetype(p, sz)
            try:
                vals = [
                    min(ax["maximum"], max(ax["minimum"], weight))
                    if ("wght" in ax.get("name", b"").decode("utf-8", "ignore").lower())
                    else ax["default"]
                    for ax in f.get_variation_axes()
                ]
                f.set_variation_by_axes(vals)
            except Exception:
                pass
            return f
    return ImageFont.load_default()


def _find_coeffs(pa, pb):
    m = []
    for p1, p2 in zip(pa, pb):
        m.append([p1[0], p1[1], 1, 0, 0, 0, -p2[0] * p1[0], -p2[0] * p1[1]])
        m.append([0, 0, 0, p1[0], p1[1], 1, -p2[1] * p1[0], -p2[1] * p1[1]])
    return np.linalg.solve(np.array(m, dtype=np.float64), np.array(pb, dtype=np.float64).reshape(8))


def _build_cam(cx, cy, vw, mw, mh, tilt=0.45, mty=305):
    mhs = float(H - mty)
    vw = min(vw, (mh * 0.96) * (W / mhs))
    vh = vw * (mhs / W)
    thw = min(mw * 0.495, vw * 0.5 * (1.0 + tilt))
    bhw = min(mw * 0.495, vw * 0.5 * 0.88)
    hh = vh * 0.5
    cx = max(thw, min(mw - thw, cx))
    cy = max(hh, min(mh - hh, cy))
    src = [(cx - thw, cy - hh), (cx + thw, cy - hh), (cx + bhw, cy + hh), (cx - bhw, cy + hh)]
    dst = [(0.0, 0.0), (float(W), 0.0), (float(W), mhs), (0.0, mhs)]
    d2s = _find_coeffs(dst, src)
    s2d = _find_coeffs(src, dst)
    hm = np.array([[s2d[0], s2d[1], s2d[2]], [s2d[3], s2d[4], s2d[5]], [s2d[6], s2d[7], 1.0]])

    def proj(x, y):
        v = hm @ np.array([x, y, 1.0])
        return (float(v[0] / v[2]), float(v[1] / v[2] + mty))

    return d2s, proj, int(mhs)


def _horizon_overlay(curve_y=386, sag=112):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    dx = (xx - W * 0.5) / (W * 0.5)
    dist = yy - (curve_y + sag * dx * dx)
    rgba = np.zeros((H, W, 4), dtype=np.float32)
    sa = np.clip((-dist + 1.5) / 4.0, 0.0, 1.0)
    rgba[:, :, 0] = 2.0 * sa; rgba[:, :, 1] = 5.0 * sa; rgba[:, :, 2] = 12.0 * sa; rgba[:, :, 3] = sa * 255.0
    outer = np.exp(-((dist + 18.0) / 58.0) ** 2) * np.clip(1.0 - np.maximum(0.0, dist - 20.0) / 80.0, 0.0, 1.0)
    rim = np.exp(-((dist - 1.0) / 14.0) ** 2)
    core = np.exp(-((dist - 0.5) / 4.2) ** 2)
    ga = np.clip(outer * 145 + rim * 175 + core * 225, 0, 255) / 255.0
    oa = ga + sa * (1.0 - ga); sf = np.maximum(oa, 1e-5)
    rgba[:, :, 0] = ((outer * 28 + rim * 78 + core * 222) * ga + rgba[:, :, 0] * sa * (1 - ga)) / sf
    rgba[:, :, 1] = ((outer * 105 + rim * 195 + core * 244) * ga + rgba[:, :, 1] * sa * (1 - ga)) / sf
    rgba[:, :, 2] = ((outer * 235 + rim * 255 + core * 255) * ga + rgba[:, :, 2] * sa * (1 - ga)) / sf
    rgba[:, :, 3] = oa * 255.0
    return Image.fromarray(np.clip(rgba, 0, 255).astype(np.uint8), "RGBA")


def _vignette():
    yy = np.linspace(0, 1, H, dtype=np.float32)[:, None]
    a = np.clip((yy - 0.62) / 0.34, 0, 1) ** 1.6 * 212
    arr = np.zeros((H, W, 4), dtype=np.uint8)
    arr[:, :, 0] = 3; arr[:, :, 1] = 6; arr[:, :, 2] = 12; arr[:, :, 3] = np.clip(a, 0, 232).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def _ease_io(u):
    u = max(0.0, min(1.0, u))
    return u * u * u * (u * (u * 6 - 15) + 10)


def _draw_text3d(d, xy, txt, font, fill=(255, 255, 255, 255), stroke=4, depth=4, anchor="mm"):
    x, y = xy
    for k in range(depth, 0, -1):
        d.text((x + k, y + k * 1.3), txt, font=font, fill=(8, 12, 22, 190), stroke_width=stroke, stroke_fill=(6, 10, 18, 180), anchor=anchor)
    d.text((x, y), txt, font=font, fill=fill, stroke_width=stroke, stroke_fill=(8, 12, 22, 240), anchor=anchor)


def _draw_pill(fx, cx, cy, text, bg=(10, 16, 30, 232), fg=(0, 240, 255, 255), font=None):
    d0 = ImageDraw.Draw(fx)
    bb = d0.textbbox((0, 0), text, font=font)
    tw, th = bb[2] - bb[0], bb[3] - bb[1]
    pw, ph = tw + 60, max(th + 30, 60)
    x0, y0 = cx - pw * 0.5, cy - ph * 0.5
    d0.rounded_rectangle((x0, y0 + 5, x0 + pw, y0 + ph + 5), radius=ph // 2, fill=(0, 0, 0, 130))
    d0.rounded_rectangle((x0, y0, x0 + pw, y0 + ph), radius=ph // 2, fill=bg)
    d0.text((cx, cy - 1), text, font=font, fill=fg, anchor="mm")


class RenderCancelled(Exception):
    pass


def render_reel(parsed: dict, out_mp4: str, wav_path: str = None, duration: float = 45.0,
                punchline: str = None, watermark: bool = True, work_dir: str = None,
                on_progress=None, cancel_check=None):
    """Render full 1080x1920 vertical map reel MP4 from parsed Timeline dict."""
    def check_cancel():
        if cancel_check and cancel_check():
            raise RenderCancelled("Render cancelled.")

    def prog(stage, pct):
        check_cancel()
        if on_progress:
            on_progress(stage, int(max(0, min(100, pct))))

    dur = max(15.0, min(60.0, float(duration)))
    total_f = int(FPS * dur)
    local_f = int(total_f * 0.28) if len(parsed["home_edges"]) >= 20 else 0
    finale_f = int(total_f * 0.84)

    os.makedirs(work_dir, exist_ok=True)
    frames_dir = os.path.join(work_dir, "frames")
    os.makedirs(frames_dir, exist_ok=True)
    tile_cache = os.path.join(BASE_DIR, "assets", "tiles_cache")

    st = parsed["stats"]
    hubs = parsed["hubs"]
    home = hubs[0]

    prog("fetching_map", 5)
    # 1) Fetch home close-up map (z=12) + wide tour map
    h_img, h_meta = _fetch_mosaic(home["lat"] - 0.16, home["lat"] + 0.16, home["lon"] - 0.19, home["lon"] + 0.19, 12, tile_cache)
    la0, la1, lo0, lo1 = st["bounds"]
    span = max(la1 - la0, lo1 - lo0, 1.5)
    pad = max(1.0, span * 0.28)
    z_wide = 8 if span < 6 else (7 if span < 12 else (6 if span < 26 else 5))
    w_img, w_meta = _fetch_mosaic(la0 - pad, la1 + pad, lo0 - pad, lo1 + pad, z_wide, tile_cache)
    w_img = _draw_borders(w_img, w_meta, la0 - pad, la1 + pad, lo0 - pad, lo1 + pad)

    # Bake glowing GPS web onto wide map
    gm = Image.new("L", (w_meta["w"], w_meta["h"]), 0)
    gd = ImageDraw.Draw(gm)
    for a, b in parsed["web_edges"]:
        gd.line([_ll2px(a[0], a[1], w_meta["z"], w_meta["x0"], w_meta["y0"]),
                 _ll2px(b[0], b[1], w_meta["z"], w_meta["x0"], w_meta["y0"])], fill=255, width=2)
    gh = np.array(gm.filter(ImageFilter.GaussianBlur(4.0)), dtype=np.float32) / 255.0
    g_core = np.array(gm, dtype=np.float32) / 255.0
    wa = np.array(w_img, dtype=np.float32)
    wa[:, :, 0] = np.clip(wa[:, :, 0] + gh * 140 + g_core * 215, 0, 255)
    wa[:, :, 1] = np.clip(wa[:, :, 1] + gh * 115 + g_core * 200, 0, 255)
    wa[:, :, 2] = np.clip(wa[:, :, 2] + gh * 58 + g_core * 165, 0, 255)
    wa_u8 = wa.astype(np.uint8)
    del gm, gd, gh, g_core, wa, w_img
    gc.collect()
    w_web = Image.fromarray(wa_u8)
    del wa_u8

    hor = _horizon_overlay(386, 112)
    vig = _vignette()
    f_track = _load_font(28, 700)
    f_hero = _load_font(118, 900)
    f_unit = _load_font(50, 800)
    f_city = _load_font(27, 900)
    f_stat = _load_font(74, 900)
    f_lbl = _load_font(25, 600)
    f_pill = _load_font(28, 800)
    f_badge = _load_font(24, 800)
    f_wm = _load_font(22, 700)

    rng = np.random.default_rng(77)
    stars = [(int(rng.integers(0, W)), int(rng.integers(0, 480)), float(rng.uniform(0.8, 2.1))) for _ in range(85)]
    palette = [(0, 240, 255), (66, 255, 178), (255, 186, 56), (255, 98, 162), (124, 226, 255), (255, 224, 72), (255, 138, 68)]

    def stamp_sky(frame):
        frame.alpha_composite(hor)
        sd = ImageDraw.Draw(frame)
        for sx, sy, sr in stars:
            if sy < 366 + int(112 * (((sx - W * 0.5) / (W * 0.5)) ** 2)):
                sd.ellipse((sx - sr, sy - sr, sx + sr, sy + sr), fill=(235, 242, 255, 190))

    def stamp_hero(fx, km_val, label):
        d = ImageDraw.Draw(fx)
        d.text((W * 0.5, 100), label, font=f_track, fill=(238, 244, 255, 235), anchor="mm")
        nt, ut = f"{int(round(km_val)):,}", " km"
        wn = d.textbbox((0, 0), nt, font=f_hero)[2]
        wu = d.textbbox((0, 0), ut, font=f_unit)[2]
        xs = W * 0.5 - (wn + wu) * 0.5
        _draw_text3d(d, (xs, 242), nt, f_hero, stroke=4, depth=5, anchor="ls")
        _draw_text3d(d, (xs + wn, 240), ut, f_unit, fill=(235, 242, 255, 255), stroke=3, depth=4, anchor="ls")

    def stamp_wm(fx):
        if watermark:
            ImageDraw.Draw(fx).text((W - 36, 48), "MapReel Studio", font=f_wm, fill=(255, 255, 255, 110), anchor="rm")

    # 2) Phase A: Live local line-by-line trace at Home Base!
    if local_f > 0:
        prog("tracing_local", 12)
        trail = h_img.copy()
        td = ImageDraw.Draw(trail)
        h_edges = parsed["home_edges"]
        px_h = [(d, _ll2px(la1, lo1, h_meta["z"], h_meta["x0"], h_meta["y0"]),
                 _ll2px(la2, lo2, h_meta["z"], h_meta["x0"], h_meta["y0"])) for d, la1, lo1, la2, lo2 in h_edges]
        last = 0
        for fi in range(local_f):
            check_cancel()
            u = fi / max(1, local_f - 1)
            cur = int(u * len(px_h))
            sparks = []
            for k in range(last, cur):
                day, p1, p2 = px_h[k]
                col = (38, 224, 255) if k < len(px_h) * 0.4 else ((68, 255, 198) if k < len(px_h) * 0.75 else (255, 212, 86))
                td.line([p1, p2], fill=col, width=2)
                if k >= cur - 18:
                    sparks.append(p2)
            last = cur
            vw = 640 + 360 * _ease_io(u)
            d2s, proj_h, mhs = _build_cam(h_meta["w"] * 0.5, h_meta["h"] * 0.5, vw, h_meta["w"], h_meta["h"], 0.34)
            frame = Image.new("RGBA", (W, H), (2, 5, 12, 255))
            frame.paste(trail.transform((W, mhs), Image.PERSPECTIVE, d2s, Image.BILINEAR).convert("RGBA"), (0, 305))
            frame.alpha_composite(vig)
            fx = Image.new("RGBA", (W, H), (0, 0, 0, 0))
            if sparks:
                gl = Image.new("RGBA", (GW, GH), (0, 0, 0, 0)); gld = ImageDraw.Draw(gl)
                for p in sparks[::2]:
                    sx, sy = proj_h(*p)
                    gld.ellipse((sx * 0.5 - 8, sy * 0.5 - 8, sx * 0.5 + 8, sy * 0.5 + 8), fill=(255, 255, 255, 215))
                frame.alpha_composite(gl.filter(ImageFilter.GaussianBlur(3.2)).resize((W, H), Image.BILINEAR))
            stamp_sky(frame)
            stamp_hero(fx, st["total_km"] * 0.35 * u, f"{home['name']} · LIVE TRACE")
            cday = px_h[min(cur, len(px_h) - 1)][0]
            _draw_pill(fx, W * 0.5, 1690, f"{cday}  ·  {cur:,} / {len(px_h):,} PATHS", fg=(66, 255, 210, 255), font=f_badge)
            stamp_wm(fx)
            frame.alpha_composite(fx)
            frame.convert("RGB").save(os.path.join(frames_dir, f"f_{fi:04d}.jpg"), quality=88)
            if fi % 30 == 0:
                prog("tracing_local", 12 + 28 * (fi / max(1, local_f)))

    # 3) Phase B & C: Wide zoom-out / zoom-in tour + grand curved-globe finale!
    prog("rendering_tour", 42)
    hpx = [_ll2px(h["lat"], h["lon"], w_meta["z"], w_meta["x0"], w_meta["y0"]) for h in hubs]
    mid_x = float(np.mean([p[0] for p in hpx]))
    mid_y = float(np.mean([p[1] for p in hpx]))
    wide_vw = max(720.0, min(w_meta["w"] * 0.92, (max(p[0] for p in hpx) - min(p[0] for p in hpx)) * 1.38 + 260))
    tour_hubs = hubs[1:] if len(hubs) > 1 else hubs

    # Build arcs from Home -> each destination
    arcs = []
    hp0 = hpx[0]
    for i, hp in enumerate(hpx[1:], 1):
        mx, my = (hp0[0] + hp[0]) * 0.5, (hp0[1] + hp[1]) * 0.5
        dx, dy = hp[0] - hp0[0], hp[1] - hp0[1]
        bend = 0.14 if i % 2 == 0 else -0.14
        cx, cy = mx - dy * bend, my + dx * bend
        pts = [(((1 - k / 48) ** 2) * hp0[0] + 2 * (1 - k / 48) * (k / 48) * cx + ((k / 48) ** 2) * hp[0],
                ((1 - k / 48) ** 2) * hp0[1] + 2 * (1 - k / 48) * (k / 48) * cy + ((k / 48) ** 2) * hp[1])
               for k in range(49)]
        arcs.append((pts, palette[(i - 1) % len(palette)]))

    tour_n = max(1, finale_f - local_f)
    for fi in range(local_f, total_f):
        check_cancel()
        is_fin = fi >= finale_f
        u_t = (fi - local_f) / tour_n
        if is_fin:
            cx, cy, vw, tilt = mid_x, mid_y, wide_vw, 0.52
            active_i = len(tour_hubs) - 1
            km_now = st["total_km"]
        else:
            seg_f = u_t * len(tour_hubs)
            active_i = min(len(tour_hubs) - 1, int(seg_f))
            lu = seg_f - active_i
            tx, ty = hpx[active_i + 1] if len(hubs) > 1 else hpx[0]
            # Smooth pull-back -> zoom-in pulse inside each stop!
            zoom_curve = math.sin(lu * math.pi)
            cx = mid_x + (tx - mid_x) * (zoom_curve ** 0.7)
            cy = mid_y + (ty - mid_y) * (zoom_curve ** 0.7)
            vw = wide_vw - (wide_vw - max(420.0, wide_vw * 0.44)) * (zoom_curve ** 0.85)
            tilt = 0.50 - 0.18 * zoom_curve
            km_now = st["total_km"] * (0.35 + 0.65 * u_t)

        d2s, proj, mhs = _build_cam(cx, cy, vw, w_meta["w"], w_meta["h"], tilt)
        frame = Image.new("RGBA", (W, H), (2, 5, 12, 255))
        frame.paste(w_web.transform((W, mhs), Image.PERSPECTIVE, d2s, Image.BILINEAR).convert("RGBA"), (0, 305))
        frame.alpha_composite(vig)

        # Glowing beams clipped neatly behind curved horizon!
        bl = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gl = Image.new("RGBA", (GW, GH), (0, 0, 0, 0)); gd = ImageDraw.Draw(gl)
        draw_list = []
        for ai, (pts, col) in enumerate(arcs):
            if not is_fin and ai > active_i:
                continue
            p_arc = 1.0 if (is_fin or ai < active_i) else min(1.0, ((u_t * len(tour_hubs)) - active_i) * 1.6)
            sub = pts[:max(2, int(p_arc * len(pts)))]
            spts = [proj(x, y) for x, y in sub]
            gd.line([(x * 0.5, y * 0.5) for x, y in spts], fill=col + (165,), width=7, joint="curve")
            draw_list.append((spts, col))
        if draw_list:
            bl.alpha_composite(gl.filter(ImageFilter.GaussianBlur(4.0)).resize((W, H), Image.BILINEAR))
            bd = ImageDraw.Draw(bl)
            for spts, col in draw_list:
                bd.line(spts, fill=col + (240,), width=6, joint="curve")
                bd.line(spts, fill=(255, 255, 255, 245), width=2, joint="curve")
        frame.alpha_composite(bl)
        stamp_sky(frame)

        fx = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        stamp_hero(fx, km_now, f"TRAVELLED IN {st['year']}")
        d = ImageDraw.Draw(fx)
        for hi, h in enumerate(hubs):
            if not is_fin and hi > active_i + 1:
                continue
            sx, sy = proj(*hpx[hi])
            if -60 <= sx <= W + 60 and 325 <= sy <= H - 220:
                col = (0, 240, 255) if hi == 0 else palette[(hi - 1) % len(palette)]
                r = 14 if (not is_fin and hi == active_i + 1) else 10
                d.ellipse((sx - r * 2.2, sy - r, sx + r * 2.2, sy + r), outline=col + (185,), width=3)
                d.ellipse((sx - r, sy - r, sx + r, sy + r), fill=col + (255,), outline=(255, 255, 255, 255), width=3)
                _draw_text3d(d, (max(96, min(W - 96, sx)), sy - 34), h["name"], f_city, stroke=4, depth=3)

        if is_fin:
            for scx, num, lbl, col in [
                (215, str(st["trips"]), "trips", (255, 92, 158, 255)),
                (515, str(st["flights"] if st["flights"] > 0 else st["trains"]),
                 "flights" if st["flights"] > 0 else "train rides", (66, 224, 255, 255)),
                (840, f"{st['pct_earth']}%", "around the Earth", (255, 224, 72, 255)),
            ]:
                _draw_text3d(d, (scx, 1525), num, f_stat, fill=col, stroke=5, depth=4)
                d.text((scx, 1582), lbl, font=f_lbl, fill=(248, 250, 255, 255), stroke_width=3, stroke_fill=(6, 10, 18, 225), anchor="mm")
            _draw_pill(fx, W * 0.5, 1690, punchline or st["default_punchline"],
                       bg=(255, 255, 255, 252), fg=(18, 22, 32, 255), font=f_pill)
        else:
            cur_h = tour_hubs[active_i]
            _draw_pill(fx, W * 0.5, 1690, f"{cur_h['name']}  ·  {cur_h['count']} VISITS",
                       fg=palette[active_i % len(palette)] + (255,), font=f_badge)

        stamp_wm(fx)
        frame.alpha_composite(fx)
        frame.convert("RGB").save(os.path.join(frames_dir, f"f_{fi:04d}.jpg"), quality=88)
        if (fi - local_f) % 45 == 0:
            prog("rendering_tour", 42 + 44 * ((fi - local_f) / max(1, total_f - local_f)))
            gc.collect()

    # Encode final H.264/AAC MP4 (low-RAM settings for free-tier containers)
    prog("encoding", 88)
    # Save a single low-res watermarked poster preview so unpaid users see proof without MP4 access
    fin_frame = os.path.join(frames_dir, f"f_{total_f - 1:04d}.jpg")
    poster_path = os.path.join(work_dir, "poster.jpg")
    if os.path.exists(fin_frame):
        pimg = Image.open(fin_frame).convert("RGB").resize((540, 960), Image.LANCZOS)
        pdraw = ImageDraw.Draw(pimg, "RGBA")
        pdraw.rectangle((0, 0, 540, 960), fill=(4, 8, 18, 85))
        pdraw.rounded_rectangle((70, 435, 470, 525), radius=24, fill=(10, 18, 36, 225), outline=(34, 230, 255, 220), width=3)
        pdraw.text((270, 466), "PREVIEW READY", font=_load_font(26, 900), fill=(34, 230, 255, 255), anchor="mm")
        pdraw.text((270, 500), "Pay to unlock HD MP4", font=_load_font(18, 700), fill=(240, 246, 255, 255), anchor="mm")
        pimg.save(poster_path, quality=80)
    gc.collect()

    cmd = ["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS),
           "-i", os.path.join(frames_dir, "f_%04d.jpg")]
    if wav_path and os.path.exists(wav_path):
        cmd += ["-i", wav_path, "-c:a", "aac", "-b:a", "192k", "-shortest"]
    cmd += ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-threads", "1",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", out_mp4]
    check_cancel()
    proc = subprocess.Popen(cmd)
    while proc.poll() is None:
        if cancel_check and cancel_check():
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=3)
            raise RenderCancelled("Render cancelled.")
        time.sleep(0.25)
    if proc.returncode != 0:
        raise subprocess.CalledProcessError(proc.returncode, cmd)
    prog("done", 100)
    return out_mp4
