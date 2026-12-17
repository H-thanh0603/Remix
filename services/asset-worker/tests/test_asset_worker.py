from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_and_generate_once_play_millions_cache():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    payload = {
        "world_id": "w_dalat_test",
        "title": "Quán Cà Phê Đà Lạt 1990",
        "style": "retro_dalat_1990",
        "npcs": [{"id": "n1", "name": "Bà Lan", "color": "#f59e0b"}],
    }
    first = client.post("/api/assets/generate-bundle", json=payload)
    assert first.status_code == 200
    data1 = first.json()
    assert data1["cover_url"].startswith("/cdn/cover_")

    # Second identical call hits content-addressable CDN cache!
    second = client.post("/api/assets/generate-bundle", json=payload)
    assert second.status_code == 200
    assert second.json()["cache_hit"] is True

    svg = client.get(data1["cover_url"])
    assert svg.status_code == 200
    assert "<svg" in svg.text


def test_tts_wav_synthesis_and_caching():
    payload = {
        "text": "Đêm nay sương Đà Lạt lạnh lắm cháu ạ.",
        "voice_id": "kokoro_vn_female_warm",
        "pitch": 0.95,
        "rate": 0.95,
    }
    r1 = client.post("/api/assets/tts", json=payload)
    assert r1.status_code == 200
    audio_url = r1.json()["audio_url"]
    wav = client.get(audio_url)
    assert wav.status_code == 200
    assert wav.content[:4] == b"RIFF"

    r2 = client.post("/api/assets/tts", json=payload)
    assert r2.json()["cache_hit"] is True
