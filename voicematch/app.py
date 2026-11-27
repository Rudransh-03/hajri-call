"""
Hajri Call voice-match sidecar (spec section 9.4). Optional: the main app treats every voice
result as 'unknown' when this service is not running.

Model: Resemblyzer (GE2E speaker encoder, 256-d, CPU). Its pretrained weights ship inside the
pip wheel, so the container needs no network at runtime.

  GET  /health   -> {"ok": true, "model": ..., "dim": 256, "threshold": 0.75}
  POST /embed    -> body: a WAV file (raw audio/wav body, or multipart field "file"/"audio")
                    resp: {"vector": [256 floats, L2-normalised], "dim": 256, "model": ..., "seconds": ..., "speech_seconds": ...}
  POST /compare  -> body: {"a": [floats], "b": [floats]}
                    resp: {"cosine": float, "match": bool, "threshold": float}

WAV input: PCM 8/16/32-bit, float32 or G.711 mu-law, any sample rate (Twilio recordings are
8 kHz), mono or multi-channel (averaged). Audio is resampled to 16 kHz before embedding.
"""
from __future__ import annotations

import logging
import os
import struct
from contextlib import asynccontextmanager
from math import gcd
from typing import List, Optional, Tuple

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

log = logging.getLogger("voicematch")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")

MODEL_NAME = "resemblyzer-ge2e-256"
TARGET_SR = 16000
THRESHOLD = float(os.environ.get("VOICEMATCH_THRESHOLD", "0.75"))
MAX_BYTES = 25 * 1024 * 1024
MAX_SECONDS = 60.0
MIN_SPEECH_SECONDS = 0.5

_encoder = None
_load_error: Optional[str] = None


def get_encoder():
    """Load the GE2E encoder once (about 17 MB of weights, CPU)."""
    global _encoder
    if _encoder is None:
        from resemblyzer import VoiceEncoder  # imported lazily: torch + librosa are slow to import

        _encoder = VoiceEncoder("cpu", verbose=False)
    return _encoder


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _load_error
    try:
        get_encoder()
        # Warm-up: the first mel spectrogram triggers numba JIT; pay it at boot, not on a call.
        rng = np.random.default_rng(0)
        await run_in_threadpool(embed_samples, (rng.standard_normal(TARGET_SR * 2) * 0.05).astype(np.float32), True)
        log.info("model loaded: %s", MODEL_NAME)
    except Exception as e:  # keep serving /health (503) so the app shows "service off"
        _load_error = f"{type(e).__name__}: {e}"
        log.exception("model failed to load")
    yield


app = FastAPI(title="Hajri Call voicematch", version="0.1.0", lifespan=lifespan)


# ───────────────────────── WAV decoding (no soundfile/ffmpeg needed) ─────────────────────────

def _decode_samples(raw: bytes, fmt_tag: int, channels: int, bits: int) -> np.ndarray:
    if fmt_tag == 1 and bits == 16:
        x = np.frombuffer(raw[: len(raw) // 2 * 2], dtype="<i2").astype(np.float32) / 32768.0
    elif fmt_tag == 1 and bits == 8:
        x = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128.0) / 128.0
    elif fmt_tag == 1 and bits == 32:
        x = np.frombuffer(raw[: len(raw) // 4 * 4], dtype="<i4").astype(np.float32) / 2147483648.0
    elif fmt_tag == 3 and bits == 32:
        x = np.frombuffer(raw[: len(raw) // 4 * 4], dtype="<f4").astype(np.float32)
    elif fmt_tag == 7 and bits == 8:  # G.711 mu-law
        u = (~np.frombuffer(raw, dtype=np.uint8)).astype(np.int32) & 0xFF
        sign = u & 0x80
        exponent = (u >> 4) & 0x07
        mantissa = u & 0x0F
        magnitude = (((mantissa << 3) + 0x84) << exponent) - 0x84
        x = np.where(sign != 0, -magnitude, magnitude).astype(np.float32) / 32768.0
    else:
        raise ValueError(f"unsupported WAV encoding (format {fmt_tag}, {bits}-bit)")
    if channels > 1:
        x = x[: len(x) // channels * channels].reshape(-1, channels).mean(axis=1)
    return x


def read_wav(data: bytes) -> Tuple[np.ndarray, int]:
    """Parse a RIFF/WAVE file → (mono float32 samples, sample rate)."""
    if len(data) < 12 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError("not a WAV file (missing RIFF/WAVE header)")
    off = 12
    fmt = None
    while off + 8 <= len(data):
        chunk = data[off : off + 4]
        size = struct.unpack_from("<I", data, off + 4)[0]
        body = off + 8
        if chunk == b"fmt ":
            fmt_tag, channels, rate = struct.unpack_from("<HHI", data, body)
            bits = struct.unpack_from("<H", data, body + 14)[0]
            if fmt_tag == 0xFFFE and size >= 26:  # WAVE_FORMAT_EXTENSIBLE
                fmt_tag = struct.unpack_from("<H", data, body + 24)[0]
            fmt = (fmt_tag, channels, rate, bits)
        elif chunk == b"data":
            if fmt is None:
                raise ValueError("WAV data chunk before fmt chunk")
            if size in (0, 0xFFFFFFFF) or body + size > len(data):
                size = len(data) - body
            fmt_tag, channels, rate, bits = fmt
            if rate <= 0 or channels <= 0:
                raise ValueError("bad WAV header")
            return _decode_samples(data[body : body + size], fmt_tag, channels, bits), rate
        off = body + size + (size % 2)
    raise ValueError("WAV has no data chunk")


def to_16k(x: np.ndarray, rate: int) -> np.ndarray:
    if rate == TARGET_SR:
        return x.astype(np.float32)
    from scipy.signal import resample_poly

    g = gcd(TARGET_SR, rate)
    return resample_poly(x, TARGET_SR // g, rate // g).astype(np.float32)


# ───────────────────────── embedding & cosine ─────────────────────────

def embed_samples(x16: np.ndarray, allow_short: bool = False) -> Tuple[np.ndarray, float]:
    """16 kHz float32 → (256-d L2-normalised embedding, seconds of speech after VAD trimming)."""
    from resemblyzer import preprocess_wav

    wav = preprocess_wav(np.clip(x16, -1.0, 1.0), source_sr=None)  # volume-normalise + trim long silences (webrtcvad)
    speech_seconds = len(wav) / TARGET_SR
    if speech_seconds < MIN_SPEECH_SECONDS and not allow_short:
        raise ValueError(f"too little speech ({speech_seconds:.2f} s; need ≥ {MIN_SPEECH_SECONDS} s)")
    emb = get_encoder().embed_utterance(wav if len(wav) else x16)
    return np.asarray(emb, dtype=np.float32), speech_seconds


def cosine(a: np.ndarray, b: np.ndarray) -> float:
    na = float(np.linalg.norm(a))
    nb = float(np.linalg.norm(b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return float(np.dot(a, b) / (na * nb))


# ───────────────────────── routes ─────────────────────────

@app.get("/health")
def health():
    if _encoder is None:
        raise HTTPException(status_code=503, detail=_load_error or "model loading")
    return {"ok": True, "model": MODEL_NAME, "dim": 256, "threshold": THRESHOLD}


async def _read_audio(request: Request) -> bytes:
    ctype = request.headers.get("content-type", "")
    if ctype.startswith("multipart/form-data"):
        form = await request.form()
        upload = form.get("file") or form.get("audio")
        if upload is None or not hasattr(upload, "read"):
            raise HTTPException(status_code=400, detail="multipart body needs a 'file' (or 'audio') field")
        data = await upload.read()
    else:
        data = await request.body()
    if not data:
        raise HTTPException(status_code=400, detail="empty body; send a WAV file")
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="audio over 25 MB")
    return data


@app.post("/embed")
async def embed(request: Request):
    if _encoder is None:
        raise HTTPException(status_code=503, detail=_load_error or "model loading")
    data = await _read_audio(request)
    try:
        x, rate = read_wav(data)
    except (ValueError, struct.error) as e:
        raise HTTPException(status_code=400, detail=str(e))
    seconds = len(x) / rate
    if seconds > MAX_SECONDS:
        raise HTTPException(status_code=413, detail=f"audio over {MAX_SECONDS:.0f} s")
    try:
        vec, speech_seconds = await run_in_threadpool(embed_samples, to_16k(x, rate))
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    return {
        "vector": [round(float(v), 6) for v in vec],
        "dim": int(vec.shape[0]),
        "model": MODEL_NAME,
        "seconds": round(seconds, 2),
        "speech_seconds": round(speech_seconds, 2),
    }


class ComparePair(BaseModel):
    a: List[float] = Field(..., min_length=1, max_length=4096)
    b: List[float] = Field(..., min_length=1, max_length=4096)


@app.post("/compare")
def compare(pair: ComparePair):
    if len(pair.a) != len(pair.b):
        raise HTTPException(status_code=400, detail=f"vector lengths differ ({len(pair.a)} vs {len(pair.b)})")
    c = cosine(np.asarray(pair.a, dtype=np.float32), np.asarray(pair.b, dtype=np.float32))
    return {"cosine": round(c, 6), "match": c >= THRESHOLD, "threshold": THRESHOLD}
