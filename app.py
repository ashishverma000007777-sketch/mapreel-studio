import json
import os
import shutil
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from music import generate_track
from renderer import parse_timeline, render_reel

BASE = Path(__file__).parent
JOBS_DIR = BASE / "jobs"
JOBS_DIR.mkdir(exist_ok=True)
MAX_UPLOAD_BYTES = 180 * 1024 * 1024  # 180 MB max Timeline JSON
JOB_TTL_SECONDS = 2 * 3600            # auto-delete videos & JSON after 2h

app = FastAPI(title="MapReel Studio API", version="1.0.0")
app.mount("/static", StaticFiles(directory=str(BASE / "static")), name="static")

# Single-worker queue keeps VPS CPU/RAM stable under concurrent uploads
RENDER_POOL = ThreadPoolExecutor(max_workers=int(os.getenv("RENDER_WORKERS", "1")))
JOBS: dict[str, dict] = {}
LOCK = threading.Lock()


def _cleanup_old_jobs():
    now = time.time()
    with LOCK:
        stale = [jid for jid, j in JOBS.items() if now - j["created_at"] > JOB_TTL_SECONDS]
        for jid in stale:
            JOBS.pop(jid, None)
            shutil.rmtree(JOBS_DIR / jid, ignore_errors=True)


def _update_job(job_id: str, **kw):
    with LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(kw)


def _run_render_job(job_id: str, parsed_path: Path, duration: float, music: str,
                    punchline: Optional[str], watermark: bool):
    work_dir = JOBS_DIR / job_id
    out_mp4 = work_dir / "reel.mp4"
    wav_path = work_dir / "track.wav"
    try:
        parsed = json.loads(parsed_path.read_text(encoding="utf-8"))
        # Privacy: delete raw parsed GPS data once loaded into memory
        parsed_path.unlink(missing_ok=True)

        wav = None
        if music in ("punjabi_fast", "cinematic"):
            _update_job(job_id, stage="generating_audio", progress=3)
            wav = generate_track(str(wav_path), duration=duration, style=music)

        render_reel(
            parsed=parsed,
            out_mp4=str(out_mp4),
            wav_path=wav,
            duration=duration,
            punchline=punchline,
            watermark=watermark,
            work_dir=str(work_dir),
            on_progress=lambda st, pct: _update_job(job_id, stage=st, progress=pct),
        )
        # Drop intermediate frames & wav immediately after MP4 encode
        shutil.rmtree(work_dir / "frames", ignore_errors=True)
        wav_path.unlink(missing_ok=True)
        size_mb = round(out_mp4.stat().st_size / (1024 * 1024), 1)
        _update_job(job_id, status="done", stage="done", progress=100, size_mb=size_mb,
                    video_url=f"/api/jobs/{job_id}/video")
    except Exception as e:
        _update_job(job_id, status="error", stage="error", error=str(e)[:300])


@app.get("/", response_class=HTMLResponse)
def index():
    return (BASE / "static" / "index.html").read_text(encoding="utf-8")


@app.get("/api/health")
def health():
    return {"ok": True, "active_jobs": sum(1 for j in JOBS.values() if j["status"] in ("queued", "running"))}


@app.post("/api/analyze")
async def analyze(file: UploadFile = File(...)):
    _cleanup_old_jobs()
    if not file.filename or not file.filename.lower().endswith(".json"):
        raise HTTPException(400, "Please upload a valid .json file.")
    job_id = uuid.uuid4().hex[:12]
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
        # Delete original upload right after parsing for user privacy
        raw_path.unlink(missing_ok=True)

    (work_dir / "parsed.json").write_text(json.dumps(parsed), encoding="utf-8")
    with LOCK:
        JOBS[job_id] = {
            "id": job_id,
            "status": "analyzed",
            "stage": "ready",
            "progress": 0,
            "stats": parsed["stats"],
            "created_at": time.time(),
            "video_url": None,
            "error": None,
        }
    return {"job_id": job_id, "stats": parsed["stats"]}


@app.post("/api/render/{job_id}")
def start_render(
    job_id: str,
    duration: float = Form(45.0),
    music: str = Form("punjabi_fast"),
    punchline: str = Form(""),
    watermark: bool = Form(True),
):
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Job not found or expired.")
        if job["status"] in ("queued", "running"):
            return {"job_id": job_id, "status": job["status"]}
        parsed_path = JOBS_DIR / job_id / "parsed.json"
        if not parsed_path.exists():
            raise HTTPException(410, "Session expired — please re-upload your JSON.")
        job["status"] = "queued"
        job["stage"] = "queued"
        job["progress"] = 1

    # Server-side clamp prevents abuse
    dur = max(15.0, min(60.0, float(duration)))
    mus = music if music in ("punjabi_fast", "cinematic", "none") else "punjabi_fast"
    pl = punchline.strip()[:80] or None

    # shortcut: free tier watermark flag trusts client form until Razorpay webhook verification is wired
    RENDER_POOL.submit(_run_render_job, job_id, parsed_path, dur, mus, pl, bool(watermark))
    return {"job_id": job_id, "status": "queued"}


@app.get("/api/jobs/{job_id}")
def job_status(job_id: str):
    with LOCK:
        job = JOBS.get(job_id)
        if not job:
            raise HTTPException(404, "Job not found or expired.")
        return job


@app.get("/api/jobs/{job_id}/video")
def download_video(job_id: str):
    mp4 = JOBS_DIR / job_id / "reel.mp4"
    if not mp4.exists():
        raise HTTPException(404, "Video not ready or expired.")
    return FileResponse(str(mp4), media_type="video/mp4", filename=f"mapreel_{job_id}.mp4")


@app.delete("/api/jobs/{job_id}")
def delete_job(job_id: str):
    with LOCK:
        JOBS.pop(job_id, None)
    shutil.rmtree(JOBS_DIR / job_id, ignore_errors=True)
    return {"deleted": True}
