import os
import wave
import numpy as np

SR = 48000


def note_hz(midi):
    return 440.0 * (2.0 ** ((midi - 69.0) / 12.0))


def generate_track(out_wav: str, duration: float = 45.0, style: str = "punjabi_fast") -> str:
    """Generate stereo 48kHz WAV tailored to exact duration. Supports 'punjabi_fast' and 'cinematic'."""
    dur = max(10.0, min(90.0, float(duration)))
    n = int(SR * dur)
    rng = np.random.default_rng(2026)
    L = np.zeros(n, dtype=np.float64)
    R = np.zeros(n, dtype=np.float64)

    def add(t_sec, sig, gain=1.0, pan=0.0):
        i0 = int(round(t_sec * SR))
        if i0 >= n or i0 < 0:
            return
        i1 = min(n, i0 + len(sig))
        seg = sig[:i1 - i0] * gain
        gl = np.cos((pan + 1.0) * np.pi / 4.0)
        gr = np.sin((pan + 1.0) * np.pi / 4.0)
        L[i0:i1] += seg * gl
        R[i0:i1] += seg * gr

    if style == "cinematic":
        # Warm uplifting travel arpeggio + deep pulse
        t = np.arange(n) / SR
        chords = [(50, 57, 62, 66), (48, 55, 60, 64), (46, 53, 58, 62), (45, 52, 57, 61)]
        bar = 2.0
        for b in range(int(dur / bar) + 1):
            t0 = b * bar
            ch = chords[b % len(chords)]
            tt = np.arange(int(SR * bar)) / SR
            env = np.sin(np.pi * np.clip(tt / bar, 0, 1)) ** 0.55
            pad = sum(np.sin(2 * np.pi * note_hz(m) * tt) * 0.22 for m in ch) * env
            add(t0, pad, 0.45, 0.0)
            for k in range(8):
                nt = note_hz(ch[k % len(ch)] + 12)
                at = np.arange(int(SR * 0.26)) / SR
                pluck = (np.sin(2 * np.pi * nt * at) + 0.3 * np.sin(4 * np.pi * nt * at)) * np.exp(-at * 9.0)
                add(t0 + k * (bar / 8.0), pluck, 0.24, -0.35 if k % 2 == 0 else 0.35)
            # Soft kick pulse
            for k in (0, 2):
                kt = np.arange(int(SR * 0.3)) / SR
                kf = 52 + 88 * np.exp(-kt * 28)
                kick = np.sin(2 * np.pi * np.cumsum(kf) / SR) * np.exp(-kt * 10)
                add(t0 + k * 0.5, kick, 0.48, 0.0)
    else:
        # Classic 140 BPM Punjabi Dhol + Tumbi + Algoza + Chimta
        bpm = 140.0
        beat = 60.0 / bpm
        step = beat / 4.0

        def dhol_bass(acc=1.0):
            t = np.arange(int(SR * 0.28)) / SR
            f = 54.0 + 115.0 * np.exp(-t * 36.0) + 18.0 * np.exp(-t * 8.0)
            ph = 2.0 * np.pi * np.cumsum(f) / SR
            body = np.sin(ph) * np.exp(-t * 9.5)
            knock = np.sin(2.0 * np.pi * 210.0 * t) * np.exp(-t * 55.0) * 0.45
            return np.tanh((body * 1.4 + knock) * 1.5) * acc

        def dhol_tilli(acc=1.0, pitch=1.0):
            t = np.arange(int(SR * 0.11)) / SR
            f = (460.0 + 380.0 * np.exp(-t * 60.0)) * pitch
            ph = 2.0 * np.pi * np.cumsum(f) / SR
            tone = (np.sin(ph) + 0.35 * np.sin(2.0 * ph + 0.4)) * np.exp(-t * 36.0)
            nz = np.diff(rng.normal(0, 1, len(t)), prepend=0) * np.exp(-t * 48.0) * 0.65
            return np.tanh((tone * 0.9 + nz) * 1.4) * acc

        def chimta():
            t = np.arange(int(SR * 0.14)) / SR
            s = sum(np.sin(2 * np.pi * f * t + k) * np.exp(-t * (26 + k * 4))
                    for k, f in enumerate([3120, 4280, 5670, 7420]))
            return s * 0.18

        def clap():
            t = np.arange(int(SR * 0.13)) / SR
            env = np.exp(-t * 38.0) + 0.5 * np.exp(-np.maximum(0, t - 0.011) * 42.0) * (t >= 0.011)
            return np.diff(rng.normal(0, 1, len(t)), prepend=0) * env * 0.5

        def tumbi(midi, d_s=0.19, slide=0.0):
            t = np.arange(int(SR * d_s)) / SR
            f = note_hz(midi) * (2.0 ** ((slide * np.exp(-t * 28.0)) / 12.0))
            ph = 2.0 * np.pi * np.cumsum(f) / SR
            s = (0.55 * np.sin(ph) + 0.45 * np.sin(2 * ph) * np.exp(-t * 6)
                 + 0.34 * np.sin(3 * ph) * np.exp(-t * 9) + 0.22 * np.sin(4 * ph) * np.exp(-t * 13))
            pick = rng.normal(0, 1, len(t)) * np.exp(-t * 180.0) * 0.42
            env = (1.0 - np.exp(-t * 900.0)) * np.exp(-t * 11.5)
            return np.tanh((s * env + pick) * 1.35)

        def sub(midi):
            t = np.arange(int(SR * 0.23)) / SR
            f = note_hz(midi)
            return np.tanh((np.sin(2 * np.pi * f * t) + 0.26 * np.sin(4 * np.pi * f * t)) * np.exp(-t * 8.5) * 1.3)

        db, dbs = dhol_bass(1.0), dhol_bass(0.65)
        t1, t2, tl = dhol_tilli(1.0, 1.0), dhol_tilli(0.75, 1.18), dhol_tilli(0.85, 0.88)
        ch, cl = chimta(), clap()

        riff_a = [(0,62,0),(1,62,0),(2,66,-1),(3,67,0),(4,69,0.5),(6,67,0),(7,66,0),(8,62,0),(10,69,-1.5),(11,70,0),(12,69,0),(13,67,0),(14,66,0),(15,64,0)]
        riff_b = [(0,74,-2),(2,72,0),(3,70,0),(4,69,0),(6,70,0),(7,69,0),(8,67,-1),(10,66,0),(11,67,0),(12,69,0),(14,66,0),(15,62,0)]

        def sw(st): return st * step + (step * 0.14 if st % 2 == 1 else 0.0)

        bars = int(dur / (beat * 4)) + 1
        for bar in range(bars):
            bt = bar * beat * 4
            if bt >= dur - 0.6:
                break
            hi = bar >= 2
            if bar == 1 or bar == max(3, bars - 6):
                for k, st in enumerate([0,2,4,6,8,9,10,11,12,13,14,15]):
                    acc = 0.35 + 0.65 * (k / 12.0)
                    add(bt + st * step, dhol_tilli(acc, 0.92 + 0.3 * (k / 12.0)), 0.62, (-1)**k * 0.25)
            elif hi:
                for st, smp, g in [(0,db,0.95),(6,dbs,0.72),(8,db,0.9),(11,dbs,0.62),(14,dbs,0.78)]:
                    add(bt + sw(st), smp, g, -0.06)
                for st, smp, g in [(0,tl,0.55),(2,t2,0.48),(3,t1,0.78),(4,t2,0.64),(6,t1,0.68),(8,tl,0.55),(10,t2,0.52),(11,t1,0.8),(12,t2,0.62),(15,t1,0.7)]:
                    add(bt + sw(st), smp, g * 0.88, 0.24)
                for st in (4, 12): add(bt + sw(st), cl, 0.4, 0.0)
                for st in (2, 6, 10, 14): add(bt + sw(st), ch, 0.24, 0.32 if st % 4 == 2 else -0.32)
                root = [38, 38, 34, 36][bar % 4]
                for st in (0, 6, 8, 14): add(bt + sw(st), sub(root), 0.34, 0.0)
            else:
                add(bt, dbs, 0.6, 0.0); add(bt + 8 * step, dbs, 0.55, 0.0)
            riff = (riff_a if bar % 4 in (0, 2) else riff_b) if hi else riff_a[:7]
            for st, m, sl in riff:
                add(bt + sw(st), tumbi(m, 0.19, sl), 0.38 if hi else 0.28, 0.18 if st % 2 == 0 else -0.18)

        add(max(0.0, dur - 1.1), dhol_bass(1.25), 0.9, 0.0)
        add(max(0.0, dur - 1.1), tumbi(74, 0.85, -2.0), 0.42, 0.0)

    fade_n = min(n, int(SR * 0.85))
    fade = np.linspace(1.0, 0.0, fade_n) ** 1.4
    L[-fade_n:] *= fade
    R[-fade_n:] *= fade
    pk = max(float(np.max(np.abs(L))), float(np.max(np.abs(R))), 1e-6)
    L = np.tanh((L / pk) * 1.15) / np.tanh(1.15) * 0.92
    R = np.tanh((R / pk) * 1.15) / np.tanh(1.15) * 0.92
    pcm = np.clip(np.stack([L, R], axis=1) * 32767.0, -32768, 32767).astype(np.int16)

    os.makedirs(os.path.dirname(out_wav), exist_ok=True)
    with wave.open(out_wav, "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(pcm.tobytes())
    return out_wav
