import hashlib
import hmac
import html
import json
import os
import re
import threading
import time
import urllib.parse
import uuid
from pathlib import Path
from typing import Optional

from fastapi import Body, FastAPI, Form, HTTPException, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse, Response
from fastapi.staticfiles import StaticFiles

BASE = Path(__file__).parent
JOBS_DIR = BASE / "jobs"
JOBS_DIR.mkdir(exist_ok=True)
INDEX_FILE = JOBS_DIR / "jobs_index.json"
FEEDBACK_FILE = JOBS_DIR / "feedback.json"
BORDERS_FILE = BASE / "assets" / "countries-50m.json"

JOB_TTL_SECONDS = int(os.getenv("JOB_TTL_SECONDS", str(24 * 3600)))

# Offline UPI payment config (override in Render -> Environment Variables if needed)
UPI_ID = os.getenv("UPI_ID", "ankushv00-7@oksbi").strip()
PAY_NAME = os.getenv("PAY_NAME", "Ankush Verma").strip()
PRICE_INR = int(os.getenv("PRICE_INR", "49"))
WHATSAPP_NUMBER = re.sub(r"\D", "", os.getenv("WHATSAPP_NUMBER", "7009765032"))
if len(WHATSAPP_NUMBER) == 10:
    WHATSAPP_NUMBER = "91" + WHATSAPP_NUMBER
SITE_URL = os.getenv("SITE_URL", "https://mapreel-studio.onrender.com").rstrip("/")
TUTORIAL_VIDEO_URL = os.getenv(
    "TUTORIAL_VIDEO_URL",
    "https://www.youtube.com/results?search_query=how+to+export+google+maps+timeline+data+json+android+iphone",
).strip()
ADMIN_KEY = os.getenv("ADMIN_KEY", "").strip()
UNLOCK_SECRET = os.getenv("UNLOCK_SECRET", "").strip() or ADMIN_KEY or "mapreel-dev-secret"

app = FastAPI(title="MapReel Studio API", version="2.0.0")
app.mount("/static", StaticFiles(directory=str(BASE / "static")), name="static")

JOBS: dict[str, dict] = {}
FEEDBACK: list[dict] = []
FB_RATE: dict[str, float] = {}
LOCK = threading.Lock()


def _load_feedback():
    if FEEDBACK_FILE.exists():
        try:
            data = json.loads(FEEDBACK_FILE.read_text(encoding="utf-8"))
            if isinstance(data, list):
                FEEDBACK.extend(data[-100:])
        except Exception:
            pass


def _save_feedback():
    try:
        tmp = FEEDBACK_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(FEEDBACK[-100:]), encoding="utf-8")
        tmp.replace(FEEDBACK_FILE)
    except Exception:
        pass


def _load_index():
    if INDEX_FILE.exists():
        try:
            data = json.loads(INDEX_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                # Old server-render jobs sitting in queued/running are cleared on restart
                for j in data.values():
                    if isinstance(j, dict) and j.get("status") in ("queued", "running"):
                        j["status"] = "cancelled"
                        j["stage"] = "browser_rendered"
                        j["progress"] = 100
                JOBS.update(data)
                _save_index()
        except Exception:
            pass


def _save_index():
    try:
        tmp = INDEX_FILE.with_suffix(".tmp")
        tmp.write_text(json.dumps(JOBS), encoding="utf-8")
        tmp.replace(INDEX_FILE)
    except Exception:
        pass


_load_index()
_load_feedback()


def _check_admin(key: str):
    if not ADMIN_KEY:
        raise HTTPException(503, "ADMIN_KEY env variable is not configured on server.")
    if not hmac.compare_digest(key or "", ADMIN_KEY):
        raise HTTPException(403, "Invalid admin key.")


def _unlock_token(job_id: str) -> str:
    return hmac.new(UNLOCK_SECRET.encode("utf-8"), f"unlock:{job_id}".encode("utf-8"), hashlib.sha256).hexdigest()


def _upi_uri(job_id: str) -> str:
    params = {
        "pa": UPI_ID,
        "pn": PAY_NAME,
        "am": str(PRICE_INR),
        "cu": "INR",
        "tn": f"MapReel {job_id}",
    }
    return "upi://pay?" + urllib.parse.urlencode(params)


def _whatsapp_url(job_id: str, utr: str = "") -> Optional[str]:
    if not WHATSAPP_NUMBER:
        return None
    msg = f"Hi, I paid Rs {PRICE_INR} for MapReel Order {job_id}."
    if utr:
        msg += f" UTR: {utr}"
    return f"https://wa.me/{WHATSAPP_NUMBER}?text=" + urllib.parse.quote(msg)


def _sanitize_stats(raw: object) -> dict:
    if not isinstance(raw, dict):
        return {}
    return {
        "year": str(raw.get("year") or "2026")[:8],
        "home_name": str(raw.get("home_name") or "")[:32],
        "total_km": max(0, min(10_000_000, int(raw.get("total_km") or 0))),
        "trips": max(0, min(1_000_000, int(raw.get("trips") or 0))),
        "pct_earth": max(0, min(100_000, int(raw.get("pct_earth") or 0))),
    }


def _public_job(j: dict) -> dict:
    paid = bool(j.get("paid", False))
    jid = j["id"]
    return {
        "id": jid,
        "status": j.get("status", "ready"),
        "stage": j.get("stage", "browser_rendered"),
        "progress": j.get("progress", 100),
        "stats": j.get("stats"),
        "file_hash": j.get("file_hash"),
        "paid": paid,
        "payment_status": j.get("payment_status", "unpaid"),
        "price_inr": PRICE_INR,
        "upi_id": UPI_ID,
        "upi_uri": _upi_uri(jid),
        "whatsapp_url": _whatsapp_url(jid, j.get("utr") or ""),
        "unlock_token": _unlock_token(jid) if paid else None,
    }


def _cleanup_old_jobs():
    now = time.time()
    changed = False
    with LOCK:
        stale = [jid for jid, j in JOBS.items() if now - j.get("created_at", now) > JOB_TTL_SECONDS]
        for jid in stale:
            JOBS.pop(jid, None)
            changed = True
        if changed:
            _save_index()


def _render_page(
    path: str = "/",
    title: str = "MapReel Studio — Google Timeline Map Reel & WhatsApp Chat Wrapped 2026",
    desc: str = "Turn your Google Maps Timeline.json into a 3D map reel or your WhatsApp chat .txt into a viral 2026 Wrapped video. 100% private in-browser render. Preview free, HD export ₹49.",
    default_tab: str = "map",
) -> HTMLResponse:
    page = (BASE / "static" / "index.html").read_text(encoding="utf-8")
    wa_help = f"https://wa.me/{WHATSAPP_NUMBER}?text=" + urllib.parse.quote("Hi, I need help with MapReel Studio.")
    canonical = f"{SITE_URL}{path}"
    og_image = f"{SITE_URL}/static/demo_poster.jpg"
    repls = {
        "__TUTORIAL_VIDEO_URL__": html.escape(TUTORIAL_VIDEO_URL, quote=True),
        "__WHATSAPP_HELP_URL__": html.escape(wa_help, quote=True),
        "__PAGE_TITLE__": html.escape(title, quote=True),
        "__PAGE_DESC__": html.escape(desc, quote=True),
        "__CANONICAL_URL__": html.escape(canonical, quote=True),
        "__OG_IMAGE__": html.escape(og_image, quote=True),
        "__SITE_URL__": html.escape(SITE_URL, quote=True),
        "__PRICE_INR__": str(PRICE_INR),
        "__INIT_TAB__": default_tab,
    }
    for k, v in repls.items():
        page = page.replace(k, v)
    return HTMLResponse(page, headers={"Cache-Control": "no-store"})


@app.get("/", response_class=HTMLResponse)
def index():
    return _render_page("/")


@app.get("/whatsapp-wrapped", response_class=HTMLResponse)
def whatsapp_wrapped_page():
    return _render_page(
        path="/whatsapp-wrapped",
        title="WhatsApp Chat Wrapped 2026 Generator — Turn Your Chat into a Viral Reel",
        desc="Create a 2026 WhatsApp Chat Wrapped video from your exported .txt file (Android & iPhone). Reply speed, who texts first, 7×24 heatmap, emojis, Green/Red Flags & Vibe Score. 100% private.",
        default_tab="wa",
    )


@app.get("/google-timeline-reel", response_class=HTMLResponse)
def timeline_reel_page():
    return _render_page(
        path="/google-timeline-reel",
        title="Google Maps Timeline JSON to 3D Map Reel Generator (Android & iPhone)",
        desc="Convert your Google Maps Timeline.json (Android semanticSegments or iPhone export) into a cinematic 9:16 3D travel map reel right in your browser. Zero uploads, instant preview.",
        default_tab="map",
    )


@app.get("/google78c83f34393e2bda.html", response_class=HTMLResponse)
def google_verify_file():
    return HTMLResponse("google-site-verification: google78c83f34393e2bda.html")


@app.get("/robots.txt", response_class=PlainTextResponse)
def robots_txt():
    body = (
        "User-agent: *\n"
        "Allow: /\n"
        "Disallow: /admin\n"
        "Disallow: /api/\n"
        f"Sitemap: {SITE_URL}/sitemap.xml\n"
    )
    return PlainTextResponse(body, headers={"Cache-Control": "public, max-age=86400"})


@app.get("/sitemap.xml")
def sitemap_xml():
    today = time.strftime("%Y-%m-%d", time.gmtime())
    urls = [
        (f"{SITE_URL}/", "weekly", "1.0"),
        (f"{SITE_URL}/whatsapp-wrapped", "weekly", "0.9"),
        (f"{SITE_URL}/google-timeline-reel", "weekly", "0.9"),
    ]
    items = "".join(
        f"<url><loc>{html.escape(loc)}</loc><lastmod>{today}</lastmod>"
        f"<changefreq>{freq}</changefreq><priority>{prio}</priority></url>"
        for loc, freq, prio in urls
    )
    xml = f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{items}</urlset>'
    return Response(content=xml, media_type="application/xml", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/assets/countries-50m.json")
def countries_borders():
    if not BORDERS_FILE.exists():
        raise HTTPException(404, "Border dataset missing.")
    return FileResponse(
        str(BORDERS_FILE),
        media_type="application/json",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "mode": "browser_render",
        "price_inr": PRICE_INR,
        "orders": len(JOBS),
        "pending_verification": sum(1 for j in JOBS.values() if j.get("payment_status") == "pending_verification"),
    }


@app.post("/api/orders")
def create_order(payload: dict = Body(default={})):
    """Create a lightweight unlock order. Reuses paid order for exact same file_hash; new JSON asks for payment."""
    _cleanup_old_jobs()
    raw = payload or {}
    stats = _sanitize_stats(raw.get("stats"))
    raw_hash = re.sub(r"[^a-f0-9]", "", str(raw.get("file_hash") or "").lower())
    file_hash = raw_hash if 16 <= len(raw_hash) <= 64 else None
    with LOCK:
        if file_hash:
            for existing in JOBS.values():
                if existing.get("file_hash") == file_hash and existing.get("paid"):
                    return _public_job(existing)
        job_id = uuid.uuid4().hex[:10].upper()
        JOBS[job_id] = {
            "id": job_id,
            "status": "ready",
            "stage": "browser_rendered",
            "progress": 100,
            "stats": stats,
            "file_hash": file_hash,
            "created_at": time.time(),
            "paid": False,
            "payment_status": "unpaid",
            "utr": None,
            "utr_at": None,
        }
        _save_index()
        return _public_job(JOBS[job_id])


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Order not found or expired.")
        return _public_job(job)


@app.post("/api/jobs/{job_id}/submit-payment")
def submit_payment(job_id: str, utr: str = Form(...)):
    clean_utr = re.sub(r"\s+", "", utr).upper()
    if not re.match(r"^[A-Z0-9]{10,22}$", clean_utr):
        raise HTTPException(400, "Enter a valid 10–22 character UPI UTR / Ref ID.")
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Order not found or expired.")
        if job.get("paid"):
            return _public_job(job)
        # Prevent reusing the exact same UTR on a different order
        for other_id, other in JOBS.items():
            if other_id != job_id and other.get("utr") == clean_utr:
                raise HTTPException(409, "This UTR has already been submitted for another order.")
        job["utr"] = clean_utr
        job["utr_at"] = time.time()
        job["payment_status"] = "pending_verification"
        _save_index()
        return _public_job(job)


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str):
    with LOCK:
        JOBS.pop(job_id, None)
        _save_index()
    return {"deleted": True}


# --- PUBLIC FEEDBACK / COMMENTS ---
@app.get("/api/feedback")
def list_feedback():
    with LOCK:
        items = list(reversed(FEEDBACK[-30:]))
        avg = round(sum(x.get("rating", 5) for x in FEEDBACK) / len(FEEDBACK), 1) if FEEDBACK else 0
        count = len(FEEDBACK)
    return {"items": items, "count": count, "avg_rating": avg}


@app.post("/api/feedback")
def post_feedback(request: Request, payload: dict = Body(default={})):
    raw = payload or {}
    name = str(raw.get("name") or "").strip()[:40] or "Anonymous"
    comment = str(raw.get("comment") or "").strip()[:300]
    try:
        rating = max(1, min(5, int(raw.get("rating") or 5)))
    except Exception:
        rating = 5
    if len(comment) < 3:
        raise HTTPException(400, "Please write at least 3 characters.")

    ip = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip() or (
        request.client.host if request.client else "unknown"
    )
    now = time.time()
    with LOCK:
        last = FB_RATE.get(ip, 0)
        if now - last < 15:
            raise HTTPException(429, "Please wait a few seconds before posting again.")
        FB_RATE[ip] = now
        entry = {
            "id": uuid.uuid4().hex[:8].upper(),
            "name": name,
            "rating": rating,
            "comment": comment,
            "created_at": int(now),
        }
        FEEDBACK.append(entry)
        if len(FEEDBACK) > 100:
            del FEEDBACK[:-100]
        _save_feedback()
    return entry


@app.delete("/api/admin/feedback/{fid}")
def admin_delete_feedback(fid: str, key: str = Query(...)):
    _check_admin(key)
    with LOCK:
        before = len(FEEDBACK)
        FEEDBACK[:] = [x for x in FEEDBACK if x.get("id") != fid]
        if len(FEEDBACK) == before:
            raise HTTPException(404, "Comment not found.")
        _save_feedback()
    return {"ok": True, "deleted": fid}


# --- ADMIN MANUAL UPI APPROVAL ---
@app.post("/api/admin/approve/{job_id}")
def admin_approve(job_id: str, key: str = Query(...)):
    _check_admin(key)
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Order not found.")
        job["paid"] = True
        job["payment_status"] = "paid"
        _save_index()
    return {"ok": True, "job_id": job_id, "paid": True}


@app.post("/api/admin/reject/{job_id}")
def admin_reject(job_id: str, key: str = Query(...)):
    _check_admin(key)
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Order not found.")
        job["paid"] = False
        job["payment_status"] = "rejected"
        _save_index()
    return {"ok": True, "job_id": job_id, "paid": False}


@app.get("/admin", response_class=HTMLResponse)
def admin_page(key: str = Query(...)):
    _check_admin(key)
    rows = []
    with LOCK:
        items = sorted(JOBS.values(), key=lambda x: -(x.get("utr_at") or x.get("created_at") or 0))
    for j in items:
        jid = html.escape(str(j.get("id", "")))
        utr = html.escape(str(j.get("utr") or "—"))
        ps = html.escape(str(j.get("payment_status") or "unpaid"))
        km = int((j.get("stats") or {}).get("total_km") or 0)
        home = html.escape(str((j.get("stats") or {}).get("home_name") or ""))
        badge_col = "#42ffb2" if j.get("paid") else ("#ffe04d" if ps == "pending_verification" else "#98a9c8")
        meta = f"{km:,} km" + (f" · {home}" if home else "")
        rows.append(
            f"<div class='row'>"
            f"<div><b>{jid}</b> <span style='color:{badge_col}'>[{ps}]</span><br>"
            f"<small>{meta} · UTR: <b>{utr}</b></small></div>"
            f"<div class='acts'>"
            f"<button onclick=\"act('/api/admin/approve/{jid}')\" class='ok'>Approve ₹{PRICE_INR}</button>"
            f"<button onclick=\"act('/api/admin/reject/{jid}')\" class='no'>Reject</button>"
            f"</div></div>"
        )
    body = "".join(rows) or "<p style='color:#98a9c8'>No orders yet.</p>"
    fb_rows = []
    with LOCK:
        fb_items = list(reversed(FEEDBACK[-30:]))
    for f in fb_items:
        fid = html.escape(str(f.get("id", "")))
        fn = html.escape(str(f.get("name", "Anonymous")))
        fc = html.escape(str(f.get("comment", "")))
        fr = "★" * int(f.get("rating", 5))
        fb_rows.append(
            f"<div class='row'><div><b>{fn}</b> <span style='color:#ffe04d'>{fr}</span><br>"
            f"<small>{fc}</small></div>"
            f"<div class='acts'><button onclick=\"del('/api/admin/feedback/{fid}')\" class='no'>Delete</button></div></div>"
        )
    fb_body = "".join(fb_rows) or "<p style='color:#98a9c8'>No feedback yet.</p>"
    return f"""<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MapReel Admin</title><style>
body{{background:#050b18;color:#eef4ff;font-family:system-ui,sans-serif;padding:20px;max-width:720px;margin:auto}}
.row{{display:flex;justify-content:space-between;align-items:center;gap:12px;background:#0e1930;border:1px solid #243b66;border-radius:14px;padding:14px;margin:10px 0;flex-wrap:wrap}}
small{{color:#98a9c8}}.acts{{display:flex;gap:8px}}
button{{border:0;border-radius:10px;padding:10px 14px;font-weight:800;cursor:pointer}}
.ok{{background:#42ffb2;color:#04121e}}.no{{background:#ff5c9e;color:#fff}}
</style></head><body><h2>MapReel Admin — Verify ₹{PRICE_INR} UPI</h2>
<p><small>Check exact ₹{PRICE_INR} + UTR in your UPI/bank app before clicking Approve. Browser renders all videos locally (zero queue).</small></p>
{body}
<h3 style="margin-top:28px">Feedback Comments</h3>
{fb_body}
<script>
async function act(u){{await fetch(u+'?key={urllib.parse.quote(key)}',{{method:'POST'}});location.reload();}}
async function del(u){{await fetch(u+'?key={urllib.parse.quote(key)}',{{method:'DELETE'}});location.reload();}}
</script>
</body></html>"""
