import hashlib
import io
import json
import math
import os
import struct
import wave
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

CACHE_DIR = Path(os.environ.get("ASSET_CACHE_DIR", "./data/cdn_cache")).resolve()
CACHE_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_ORIGINS = [
    o.strip()
    for o in os.environ.get("ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if o.strip()
]

app = FastAPI(
    title="VerseLoom Asset & Media Pipeline",
    version="0.2.0",
    description="Generate Once, Play Millions — Content-addressable Flux/SVG, Kokoro/WAV, TripoSR/GLB asset worker",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


@app.middleware("http")
async def add_security_headers(request, call_next):
    response = await call_next(request)
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = "frame-ancestors 'none'"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response

STATS = {
    "generated_assets": 0,
    "cdn_cache_hits": 0,
    "remote_provider_calls": 0,
}

STYLE_THEMES = {
    "retro_dalat_1990": ("#13111c", "#2d231c", "#e6a15c", "Dalat 1990 Retro Film"),
    "pixel_art_cyberpunk": ("#090b16", "#131a2e", "#22d3ee", "Cyberpunk Neon Pixel"),
    "scifi_2150": ("#060c18", "#111c2e", "#38bdf8", "Deep Space 2150"),
    "anime_fantasy": ("#141026", "#241e38", "#c084fc", "Anime Arcane"),
    "watercolor_noir": ("#12151a", "#252930", "#fb7185", "Watercolor Noir"),
    "pixel_dungeon": ("#120d0d", "#29211e", "#f97316", "Pixel Dungeon"),
}


class NpcSpriteSpec(BaseModel):
    id: str
    name: str
    color: str = "#38bdf8"


class BundleRequest(BaseModel):
    world_id: str
    title: str
    style: str = "retro_dalat_1990"
    accent_color: str | None = None
    npcs: list[NpcSpriteSpec] = Field(default_factory=list)


class TtsRequest(BaseModel):
    text: str
    voice_id: str = "kokoro_vn_neutral"
    pitch: float = 1.0
    rate: float = 1.0


class Mesh3dRequest(BaseModel):
    world_id: str
    prompt: str
    style: str = "scifi_2150"


def _hash_key(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode("utf-8")).hexdigest()[:16]


def _escape_xml(s: str) -> str:
    return (
        s.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def _generate_cover_svg(title: str, style: str, accent_override: str | None, npcs: list[NpcSpriteSpec]) -> str:
    bg, floor, default_accent, label = STYLE_THEMES.get(style, STYLE_THEMES["retro_dalat_1990"])
    accent = accent_override or default_accent
    npc_dots = "".join(
        f'<g transform="translate({120 + i * 115}, 340)">'
        f'<circle cx="0" cy="0" r="24" fill="{_escape_xml(n.color)}" fill-opacity="0.24" stroke="{_escape_xml(n.color)}" stroke-width="2.5"/>'
        f'<circle cx="0" cy="-4" r="9" fill="{_escape_xml(n.color)}"/>'
        f'<text x="0" y="44" text-anchor="middle" fill="#e2e8f0" font-size="13" font-family="monospace">{_escape_xml(n.name[:12])}</text>'
        f"</g>"
        for i, n in enumerate(npcs[:5])
    )
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="{bg}"/>
      <stop offset="100%" stop-color="{floor}"/>
    </linearGradient>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse">
      <path d="M 32 0 L 0 0 0 32" fill="none" stroke="{accent}" stroke-opacity="0.09" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="800" height="450" fill="url(#bg)"/>
  <rect width="800" height="450" fill="url(#grid)"/>
  <rect x="24" y="24" width="752" height="402" rx="18" fill="none" stroke="{accent}" stroke-opacity="0.4" stroke-width="2"/>
  <text x="54" y="76" fill="{accent}" font-family="monospace" font-size="16" font-weight="700">{_escape_xml(label.upper())} • ASSET PIPELINE</text>
  <text x="54" y="148" fill="#f8fafc" font-family="system-ui,sans-serif" font-size="34" font-weight="800">{_escape_xml(title[:38])}</text>
  <text x="54" y="190" fill="#94a3b8" font-family="monospace" font-size="15">Generate Once, Play Millions • Cached on VerseLoom CDN</text>
  {npc_dots}
</svg>"""


def _generate_tileset_svg(style: str, accent_override: str | None) -> str:
    bg, floor, default_accent, _ = STYLE_THEMES.get(style, STYLE_THEMES["retro_dalat_1990"])
    accent = accent_override or default_accent
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="256" height="64" viewBox="0 0 256 64">
  <rect x="0" y="0" width="64" height="64" fill="{floor}" stroke="{bg}" stroke-width="2"/>
  <rect x="64" y="0" width="64" height="64" fill="{bg}" stroke="{accent}" stroke-opacity="0.4" stroke-width="2"/>
  <rect x="128" y="0" width="64" height="64" fill="{floor}" stroke="{accent}" stroke-width="3"/>
  <rect x="142" y="14" width="36" height="36" rx="6" fill="{accent}" fill-opacity="0.35"/>
  <rect x="192" y="0" width="64" height="64" fill="{bg}"/>
  <circle cx="224" cy="32" r="18" fill="{accent}" fill-opacity="0.65"/>
</svg>"""


def _synthesize_procedural_wav(text: str, pitch: float = 1.0, rate: float = 1.0) -> bytes:
    sample_rate = 16000
    syllables = max(3, min(14, len(text.split())))
    syllable_dur = max(0.06, min(0.16, 0.105 / max(0.5, rate)))
    base_freq = 210.0 * max(0.6, min(1.8, pitch))

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        frames = bytearray()
        for idx in range(syllables):
            char_code = ord(text[idx % len(text)]) if text else 65
            freq = base_freq + ((char_code % 9) - 4) * 18.0
            n_samples = int(sample_rate * syllable_dur)
            for s in range(n_samples):
                t = s / sample_rate
                env = math.sin(math.pi * (s / max(1, n_samples)))
                val = 0.22 * env * (
                    0.7 * math.sin(2 * math.pi * freq * t)
                    + 0.3 * math.sin(2 * math.pi * (freq * 1.5) * t)
                )
                frames.extend(struct.pack("<h", int(max(-1.0, min(1.0, val)) * 32767)))
        wf.writeframes(bytes(frames))
    return buf.getvalue()


def _build_minimal_valid_glb(prompt: str, style: str) -> bytes:
    """
    Constructs a valid minimal glTF 2.0 binary (.glb) placeholder mesh header
    when TripoSR GPU endpoint is not configured.
    """
    gltf = {
        "asset": {"version": "2.0", "generator": "VerseLoom-AssetWorker-TripoSR-Fallback"},
        "extras": {"prompt": prompt[:120], "style": style},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "VerseLoomSceneRoot"}],
    }
    json_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(json_bytes) % 4)) % 4
    json_bytes += b" " * pad
    total_len = 12 + 8 + len(json_bytes)
    header = struct.pack("<4sII", b"glTF", 2, total_len)
    chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    return header + chunk


def _try_remote_flux_image(title: str, style: str) -> bytes | None:
    flux_url = os.environ.get("FLUX_API_URL")
    if not flux_url:
        return None
    headers = {"Content-Type": "application/json"}
    if api_key := os.environ.get("FLUX_API_KEY"):
        headers["Authorization"] = f"Bearer {api_key}"
    try:
        resp = httpx.post(
            flux_url,
            headers=headers,
            json={"prompt": f"{title}, {style}, top-down 2D game art", "width": 800, "height": 450},
            timeout=15.0,
        )
        if resp.status_code == 200 and resp.content:
            STATS["remote_provider_calls"] += 1
            return resp.content
    except httpx.HTTPError:
        return None
    return None


def _try_remote_kokoro_tts(req: TtsRequest) -> bytes | None:
    kokoro_url = os.environ.get("KOKORO_TTS_URL")
    if not kokoro_url:
        return None
    try:
        resp = httpx.post(
            kokoro_url,
            json={"text": req.text, "voice": req.voice_id, "speed": req.rate},
            timeout=10.0,
        )
        if resp.status_code == 200 and resp.content[:4] == b"RIFF":
            STATS["remote_provider_calls"] += 1
            return resp.content
    except httpx.HTTPError:
        return None
    return None


def _try_remote_triposr(req: Mesh3dRequest) -> bytes | None:
    tripo_url = os.environ.get("TRIPOSR_API_URL")
    if not tripo_url:
        return None
    try:
        resp = httpx.post(
            tripo_url,
            json={"prompt": req.prompt, "style": req.style, "format": "glb"},
            timeout=30.0,
        )
        if resp.status_code == 200 and resp.content[:4] == b"glTF":
            STATS["remote_provider_calls"] += 1
            return resp.content
    except httpx.HTTPError:
        return None
    return None


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "verseloom-asset-worker",
        "providers": {
            "image": "flux_remote" if os.environ.get("FLUX_API_URL") else "procedural_svg_zero_cost",
            "tts": "kokoro_remote" if os.environ.get("KOKORO_TTS_URL") else "procedural_wav_synth",
            "mesh_3d": "triposr_remote" if os.environ.get("TRIPOSR_API_URL") else "procedural_glb_fallback",
        },
        "cache_stats": STATS,
    }


@app.post("/api/assets/generate-bundle")
def generate_bundle(req: BundleRequest):
    key = _hash_key(req.world_id, req.title, req.style, req.accent_color or "", str(len(req.npcs)))
    png_cover = CACHE_DIR / f"cover_{key}.png"
    svg_cover = CACHE_DIR / f"cover_{key}.svg"
    tileset_file = CACHE_DIR / f"tileset_{key}.svg"

    existing_cover = png_cover if png_cover.exists() else (svg_cover if svg_cover.exists() else None)
    cache_hit = existing_cover is not None and tileset_file.exists()

    if cache_hit:
        STATS["cdn_cache_hits"] += 1
        cover_file = existing_cover
    else:
        remote_img = _try_remote_flux_image(req.title, req.style)
        if remote_img:
            png_cover.write_bytes(remote_img)
            cover_file = png_cover
        else:
            svg_cover.write_text(
                _generate_cover_svg(req.title, req.style, req.accent_color, req.npcs),
                encoding="utf-8",
            )
            cover_file = svg_cover

        tileset_file.write_text(
            _generate_tileset_svg(req.style, req.accent_color),
            encoding="utf-8",
        )
        STATS["generated_assets"] += 2

    return {
        "world_id": req.world_id,
        "cache_key": key,
        "cache_hit": cache_hit,
        "cover_url": f"/cdn/{cover_file.name}",
        "tileset_url": f"/cdn/{tileset_file.name}",
        "style": req.style,
    }


@app.post("/api/assets/tts")
def synthesize_tts(req: TtsRequest):
    key = _hash_key("tts", req.voice_id, f"{req.pitch:.2f}", f"{req.rate:.2f}", req.text[:240])
    wav_file = CACHE_DIR / f"tts_{key}.wav"
    cache_hit = wav_file.exists()
    if cache_hit:
        STATS["cdn_cache_hits"] += 1
    else:
        remote_wav = _try_remote_kokoro_tts(req)
        wav_bytes = remote_wav if remote_wav else _synthesize_procedural_wav(req.text, req.pitch, req.rate)
        wav_file.write_bytes(wav_bytes)
        STATS["generated_assets"] += 1

    return {
        "cache_key": key,
        "cache_hit": cache_hit,
        "audio_url": f"/cdn/{wav_file.name}",
        "voice_id": req.voice_id,
    }


@app.post("/api/assets/3d")
def generate_3d_mesh(req: Mesh3dRequest):
    key = _hash_key("glb", req.world_id, req.style, req.prompt[:200])
    glb_file = CACHE_DIR / f"mesh_{key}.glb"
    cache_hit = glb_file.exists()
    if cache_hit:
        STATS["cdn_cache_hits"] += 1
    else:
        remote_glb = _try_remote_triposr(req)
        glb_bytes = remote_glb if remote_glb else _build_minimal_valid_glb(req.prompt, req.style)
        glb_file.write_bytes(glb_bytes)
        STATS["generated_assets"] += 1

    return {
        "cache_key": key,
        "cache_hit": cache_hit,
        "model_url": f"/cdn/{glb_file.name}",
        "format": "glb",
    }


@app.get("/cdn/{filename}")
def serve_cdn_asset(filename: str):
    if "/" in filename or ".." in filename or "\\" in filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    path = CACHE_DIR / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Asset not found")
    if filename.endswith(".svg"):
        return Response(content=path.read_text(encoding="utf-8"), media_type="image/svg+xml")
    if filename.endswith(".png"):
        return FileResponse(path, media_type="image/png")
    if filename.endswith(".wav"):
        return FileResponse(path, media_type="audio/wav")
    if filename.endswith(".glb"):
        return FileResponse(path, media_type="model/gltf-binary")
    return FileResponse(path)
