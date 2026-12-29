# MapReel Studio

FastAPI + FFmpeg web app that turns any Google Maps `Timeline.json` into a 9:16 (`1080×1920`) curved-globe map reel with live home-city line tracing, neon route beams, zoom-out/zoom-in city stops, and synthesized 140 BPM Punjabi dhol / cinematic travel music.

## Offline UPI Paywall (₹99 default)
No MP4 (not even watermarked) is served or downloadable until you approve the payment in `/admin`.
Unpaid users see only a low-res locked `poster.jpg` preview, UPI QR + 1-tap GPay/PhonePe/Paytm link, and a UTR input.

## Required Environment Variables (Render / Railway / VPS)
- `UPI_ID` — your personal UPI ID (e.g. `ashish@okaxis`)
- `PRICE_INR` — default `99`
- `ADMIN_KEY` — strong secret string for `/admin?key=YOUR_SECRET`
- `PAY_NAME` — display name in UPI app (default `MapReel Studio`)
- `WHATSAPP_NUMBER` — optional, digits with country code (e.g. `919876543210`)
- `RENDER_WORKERS` — `1` (recommended on 2 GB RAM) or `2` (4+ GB RAM)

## Run locally / Docker
```bash
docker build -t mapreel-studio .
docker run -p 8000:8000 -e UPI_ID=you@upi -e ADMIN_KEY=change-me-strong -e PRICE_INR=99 mapreel-studio
```

## Admin Approval URL
Open `https://<your-domain>/admin?key=<ADMIN_KEY>` → verify exact ₹99 + UTR in your UPI/bank app → tap **Approve ₹99**. The user's browser automatically unlocks the HD `<video>` player & Download button.
