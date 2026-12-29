import gc
import hmac
import html
import json
import os
import re
import shutil
import threading
import time
import urllib.parse
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from music import generate_track
from renderer import RenderCancelled, parse_timeline, render_reel

BASE = Path(__file__).parent
JOBS_DIR = BASE / "jobs"
JOBS_DIR.mkdir(exist_ok=True)
INDEX_FILE = JOBS_DIR / "jobs_index.json"

MAX_UPLOAD_BYTES = 180 * 1024 * 1024
JOB_TTL_SECONDS = int(os.getenv("JOB_TTL_SECONDS", str(6 * 3600)))

# Offline UPI payment config (override in Render -> Environment Variables if needed)
UPI_ID = os.getenv("UPI_ID", "ankushv00-7@oksbi").strip()
PAY_NAME = os.getenv("PAY_NAME", "Ankush Verma").strip()
PRICE_INR = int(os.getenv("PRICE_INR", "99"))
WHATSAPP_NUMBER = re.sub(r"\D", "", os.getenv("WHATSAPP_NUMBER", ""))
ADMIN_KEY = os.getenv("ADMIN_KEY", "").strip()

app = FastAPI(title="MapReel Studio API", version="1.1.0")
app.mount("/static", StaticFiles(directory=str(BASE / "static")), name="static")

RENDER_POOL = ThreadPoolExecutor(max_workers=int(os.getenv("RENDER_WORKERS", "1")))
JOBS: dict[str, dict] = {}
CANCELLED_JOBS: set[str] = set()
LOCK = threading.Lock()


def _load_index():
    if INDEX_FILE.exists():
        try:
            data = json.loads(INDEX_FILE.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                # Recover jobs orphaned in queue/running by a prior restart
                for j in data.values():
                    if isinstance(j, dict) and j.get("status") in ("queued", "running"):
                        j["status"] = "error"
                        j["stage"] = "error"
                        j["error"] = "Server restarted during render — please retry."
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


def _check_admin(key: str):
    if not ADMIN_KEY:
        raise HTTPException(503, "ADMIN_KEY env variable is not configured on server.")
    if not hmac.compare_digest(key or "", ADMIN_KEY):
        raise HTTPException(403, "Invalid admin key.")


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
    msg = f"Hi, I paid Rs {PRICE_INR} for MapReel Job {job_id}."
    if utr:
        msg += f" UTR: {utr}"
    return f"https://wa.me/{WHATSAPP_NUMBER}?text=" + urllib.parse.quote(msg)


def _public_job(j: dict) -> dict:
    paid = bool(j.get("paid", False))
    jid = j["id"]
    out = {
        "id": jid,
        "status": j["status"],
        "stage": j["stage"],
        "progress": j["progress"],
        "stats": j.get("stats"),
        "size_mb": j.get("size_mb"),
        "error": j.get("error"),
        "paid": paid,
        "payment_status": j.get("payment_status", "unpaid"),
        "price_inr": PRICE_INR,
        "upi_id": UPI_ID,
        "upi_uri": _upi_uri(jid),
        "whatsapp_url": _whatsapp_url(jid, j.get("utr") or ""),
        "poster_url": f"/api/jobs/{jid}/poster" if j.get("status") == "done" else None,
        # Strictly withheld until admin approves payment!
        "video_url": f"/api/jobs/{jid}/video" if (paid and j.get("status") == "done") else None,
    }
    return out


def _cleanup_old_jobs():
    now = time.time()
    changed = False
    with LOCK:
        stale = [jid for jid, j in JOBS.items() if now - j.get("created_at", now) > JOB_TTL_SECONDS]
        for jid in stale:
            JOBS.pop(jid, None)
            CANCELLED_JOBS.discard(jid)
            shutil.rmtree(JOBS_DIR / jid, ignore_errors=True)
            changed = True
        if changed:
            _save_index()


def _is_cancelled(job_id: str) -> bool:
    with LOCK:
        job = JOBS.get(job_id)
        return (
            job_id in CANCELLED_JOBS
            or job is None
            or job.get("status") == "cancelled"
            or job.get("payment_status") == "rejected"
        )


def _update_job(job_id: str, **kw):
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            return
        if job_id in CANCELLED_JOBS or job.get("status") == "cancelled":
            return
        job.update(kw)
        _save_index()


def _run_render_job(job_id: str, parsed_path: Path, duration: float, music: str,
                    punchline: Optional[str]):
    work_dir = JOBS_DIR / job_id
    out_mp4 = work_dir / "reel.mp4"
    wav_path = work_dir / "track.wav"
    try:
        if _is_cancelled(job_id):
            raise RenderCancelled()
        _update_job(job_id, status="running", stage="loading_data", progress=2)
        parsed = json.loads(parsed_path.read_text(encoding="utf-8"))
        parsed_path.unlink(missing_ok=True)
        gc.collect()

        wav = None
        if music in ("punjabi_fast", "cinematic"):
            if _is_cancelled(job_id):
                raise RenderCancelled()
            _update_job(job_id, stage="generating_audio", progress=3)
            wav = generate_track(str(wav_path), duration=duration, style=music)
            gc.collect()

        if _is_cancelled(job_id):
            raise RenderCancelled()
        # Always render clean HD master; server withholds /video until paid=True
        render_reel(
            parsed=parsed,
            out_mp4=str(out_mp4),
            wav_path=wav,
            duration=duration,
            punchline=punchline,
            watermark=False,
            work_dir=str(work_dir),
            on_progress=lambda st, pct: _update_job(job_id, stage=st, progress=pct),
            cancel_check=lambda: _is_cancelled(job_id),
        )
        del parsed
        if _is_cancelled(job_id):
            raise RenderCancelled()
        shutil.rmtree(work_dir / "frames", ignore_errors=True)
        wav_path.unlink(missing_ok=True)
        gc.collect()

        size_mb = round(out_mp4.stat().st_size / (1024 * 1024), 1)
        _update_job(job_id, status="done", stage="done", progress=100, size_mb=size_mb)
    except RenderCancelled:
        parsed_path.unlink(missing_ok=True)
        shutil.rmtree(work_dir / "frames", ignore_errors=True)
        wav_path.unlink(missing_ok=True)
        out_mp4.unlink(missing_ok=True)
        gc.collect()
    except Exception as e:
        gc.collect()
        if not _is_cancelled(job_id):
            _update_job(job_id, status="error", stage="error", error=str(e)[:300])


@app.get("/", response_class=HTMLResponse)
def index():
    return (BASE / "static" / "index.html").read_text(encoding="utf-8")


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "price_inr": PRICE_INR,
        "active_jobs": sum(1 for j in JOBS.values() if j["status"] in ("queued", "running")),
    }


@app.post("/api/analyze")
async def analyze(file: UploadFile = File(...)):
    _cleanup_old_jobs()
    if not file.filename or not file.filename.lower().endswith(".json"):
        raise HTTPException(400, "Please upload a valid .json file.")
    job_id = uuid.uuid4().hex[:10].upper()
    work_dir = JOBS_DIR / job_id
    work_dir.mkdir(parents=True, exist_ok=True)
    raw_path = work_dir / "upload.json"

    size = 0
    with open(raw_path, "wb") as out:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                shutil.rmtree(work_dir, ignore_errors=True)
                raise HTTPException(413, "File exceeds 180 MB limit.")
            out.write(chunk)

    try:
        parsed = parse_timeline(str(raw_path), geocode=True)
    except Exception as e:
        shutil.rmtree(work_dir, ignore_errors=True)
        raise HTTPException(400, f"Could not parse Timeline JSON: {e}")
    finally:
        raw_path.unlink(missing_ok=True)
        gc.collect()

    (work_dir / "parsed.json").write_text(json.dumps(parsed), encoding="utf-8")
    stats = parsed["stats"]
    del parsed
    gc.collect()

    with LOCK:
        JOBS[job_id] = {
            "id": job_id,
            "status": "analyzed",
            "stage": "ready",
            "progress": 0,
            "stats": stats,
            "created_at": time.time(),
            "size_mb": None,
            "error": None,
            "paid": False,
            "payment_status": "unpaid",
            "utr": None,
            "utr_at": None,
        }
        _save_index()
    return {"job_id": job_id, "stats": stats, "price_inr": PRICE_INR}


@app.post("/api/render/{job_id}")
def start_render(
    job_id: str,
    duration: float = Form(45.0),
    music: str = Form("punjabi_fast"),
    punchline: str = Form(""),
):
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Job not found or expired.")
        if job["status"] in ("queued", "running", "done"):
            return {"job_id": job_id, "status": job["status"]}
        parsed_path = JOBS_DIR / job_id / "parsed.json"
        if not parsed_path.exists():
            raise HTTPException(410, "Session expired — please re-upload your JSON.")
        job["status"] = "queued"
        job["stage"] = "queued"
        job["progress"] = 1
        _save_index()

    dur = max(15.0, min(60.0, float(duration)))
    mus = music if music in ("punjabi_fast", "cinematic", "none") else "punjabi_fast"
    pl = punchline.strip()[:80] or None
    RENDER_POOL.submit(_run_render_job, job_id, parsed_path, dur, mus, pl)
    return {"job_id": job_id, "status": "queued"}


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Job not found or expired.")
        return _public_job(job)


@app.get("/api/jobs/{job_id}/poster")
def get_poster(job_id: str):
    poster = JOBS_DIR / job_id / "poster.jpg"
    if not poster.exists():
        raise HTTPException(404, "Preview poster not ready yet.")
    return FileResponse(str(poster), media_type="image/jpeg")


@app.post("/api/jobs/{job_id}/submit-payment")
def submit_payment(job_id: str, utr: str = Form(...)):
    clean_utr = re.sub(r"\s+", "", utr).upper()
    if not re.match(r"^[A-Z0-9]{10,22}$", clean_utr):
        raise HTTPException(400, "Enter a valid 10–22 character UPI UTR / Ref ID.")
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Job not found or expired.")
        if job.get("paid"):
            return _public_job(job)
        # Prevent reusing the exact same UTR on a different job
        for other_id, other in JOBS.items():
            if other_id != job_id and other.get("utr") == clean_utr:
                raise HTTPException(409, "This UTR has already been submitted for another order.")
        job["utr"] = clean_utr
        job["utr_at"] = time.time()
        job["payment_status"] = "pending_verification"
        _save_index()
        return _public_job(job)


@app.get("/api/jobs/{job_id}/video")
def download_video(job_id: str):
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Job not found or expired.")
        # STRICT PAYWALL: even direct URL access cannot stream or download before approval
        if not job.get("paid", False):
            raise HTTPException(402, f"Payment of Rs {PRICE_INR} required before download.")
    mp4 = JOBS_DIR / job_id / "reel.mp4"
    if not mp4.exists():
        raise HTTPException(404, "Video not ready or expired.")
    return FileResponse(str(mp4), media_type="video/mp4", filename=f"mapreel_{job_id}.mp4")


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str):
    with LOCK:
        CANCELLED_JOBS.add(job_id)
        JOBS.pop(job_id, None)
        _save_index()
    shutil.rmtree(JOBS_DIR / job_id, ignore_errors=True)
    return {"deleted": True}


# --- ADMIN MANUAL UPI APPROVAL ---
@app.post("/api/admin/approve/{job_id}")
def admin_approve(job_id: str, key: str = Query(...)):
    _check_admin(key)
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Job not found.")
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
            raise HTTPException(404, "Job not found.")
        job["paid"] = False
        job["payment_status"] = "rejected"
        cancelled = job.get("status") in ("queued", "running")
        if cancelled:
            CANCELLED_JOBS.add(job_id)
            job["status"] = "cancelled"
            job["stage"] = "cancelled"
            job["error"] = "Rejected by admin."
        new_status = job["status"]
        _save_index()
    if cancelled:
        (JOBS_DIR / job_id / "parsed.json").unlink(missing_ok=True)
    return {"ok": True, "job_id": job_id, "paid": False, "status": new_status}


@app.get("/admin", response_class=HTMLResponse)
def admin_page(key: str = Query(...)):
    _check_admin(key)
    ek = html.escape(key)
    rows = []
    with LOCK:
        items = sorted(JOBS.values(), key=lambda x: -(x.get("utr_at") or x.get("created_at") or 0))
    for j in items:
        jid = html.escape(str(j.get("id", "")))
        utr = html.escape(str(j.get("utr") or "—"))
        ps = html.escape(str(j.get("payment_status") or "unpaid"))
        st = html.escape(str(j.get("status") or ""))
        km = int((j.get("stats") or {}).get("total_km") or 0)
        badge_col = "#42ffb2" if j.get("paid") else ("#ffe04d" if ps == "pending_verification" else "#98a9c8")
        rows.append(
            f"<div class='row'>"
            f"<div><b>{jid}</b> <span style='color:{badge_col}'>[{ps}]</span><br>"
            f"<small>Render: {st} · {km:,} km · UTR: <b>{utr}</b></small></div>"
            f"<div class='acts'>"
            f"<button onclick=\"act('/api/admin/approve/{jid}')\" class='ok'>Approve ₹{PRICE_INR}</button>"
            f"<button onclick=\"act('/api/admin/reject/{jid}')\" class='no'>Reject</button>"
            f"</div></div>"
        )
    body = "".join(rows) or "<p style='color:#98a9c8'>No jobs yet.</p>"
    return f"""<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MapReel Admin</title><style>
body{{background:#050b18;color:#eef4ff;font-family:system-ui,sans-serif;padding:20px;max-width:720px;margin:auto}}
.row{{display:flex;justify-content:space-between;align-items:center;gap:12px;background:#0e1930;border:1px solid #243b66;border-radius:14px;padding:14px;margin:10px 0;flex-wrap:wrap}}
small{{color:#98a9c8}}.acts{{display:flex;gap:8px}}
button{{border:0;border-radius:10px;padding:10px 14px;font-weight:800;cursor:pointer}}
.ok{{background:#42ffb2;color:#04121e}}.no{{background:#ff5c9e;color:#fff}}
</style></head><body><h2>MapReel Admin — Verify ₹{PRICE_INR} UPI</h2>
<p><small>Check exact ₹{PRICE_INR} + UTR in your UPI/bank app before clicking Approve.</small></p>
{body}
<script>async function act(u){{await fetch(u+'?key={urllib.parse.quote(key)}',{{method:'POST'}});location.reload();}}</script>
</body></html>"""
