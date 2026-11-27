# Optional voice-match sidecar (spec §9.4). Started only with: docker compose --profile voice up
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    NUMBA_CACHE_DIR=/tmp/numba \
    VOICEMATCH_THRESHOLD=0.75

WORKDIR /app

# libsndfile: soundfile's Linux arm64 wheel doesn't bundle it (librosa imports soundfile at first use).
RUN apt-get update && apt-get install -y --no-install-recommends libsndfile1 && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
# 1) CPU-only torch from the PyTorch CPU index (x86_64: +cpu wheel, arm64: plain wheel; no CUDA).
# 2) Everything else, pinned. 3) Resemblyzer without its deps (see requirements.txt).
RUN pip install --index-url https://download.pytorch.org/whl/cpu torch==2.4.1 \
 && pip install -r requirements.txt \
 && pip install --no-deps resemblyzer==0.1.4 \
 && python -c "import resemblyzer, webrtcvad, librosa, librosa.feature, soundfile, torch; print('torch', torch.__version__, 'sndfile', soundfile.__libsndfile_version__)"

COPY app.py .

RUN useradd --system --uid 10001 --no-create-home voicematch
USER voicematch

EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=5 \
  CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3).status == 200 else 1)"

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
