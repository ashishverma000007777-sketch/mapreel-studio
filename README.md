# MapReel Studio

FastAPI + FFmpeg web app that turns any Google Maps `Timeline.json` into a 9:16 (`1080×1920`) curved-globe map reel with live home-city line tracing, neon route beams, zoom-out/zoom-in city stops, and synthesized 140 BPM Punjabi dhol / cinematic travel music.

## Run locally
```bash
pip install -r requirements.txt
uvicorn app:app --host 0.0.0.0 --port 8000
```
Open `http://localhost:8000`.

## Deploy (Docker / Railway / Render / VPS)
```bash
docker build -t mapreel-studio .
docker run -p 8000:8000 -e RENDER_WORKERS=2 mapreel-studio
```

## API
- `POST /api/analyze` — upload `Timeline.json` (max 180 MB), strips raw upload immediately, returns stats + `job_id`.
- `POST /api/render/{job_id}` — form fields: `duration` (15–60), `music` (`punjabi_fast` | `cinematic` | `none`), `punchline`, `watermark`.
- `GET /api/jobs/{job_id}` — live status & `%` progress.
- `GET /api/jobs/{job_id}/video` — download final H.264/AAC MP4.
- `DELETE /api/jobs/{job_id}` — delete user data immediately.

## Monetization hook
`watermark=true` is enabled by default in `index.html`. To unlock watermark-free HD exports after Razorpay payment, verify the Razorpay signature server-side and pass `watermark=False` only for verified `payment_id` orders.
