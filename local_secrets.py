"""Encrypted local API key store for self-hosted mode (.config/local_keys.json).

Persists BYOK keys (Gemini, ElevenLabs, fal.ai, Upload-Post) on the local disk
alongside .env fallbacks so the dashboard never re-prompts across browser
sessions, ports, or Docker restarts. Never exposes plaintext keys over HTTP.
"""

import json
import os

from cryptography.fernet import Fernet, InvalidToken

CONFIG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".config")
STORE_PATH = os.path.join(CONFIG_DIR, "local_keys.json")
KEY_PATH = os.path.join(CONFIG_DIR, ".local_keys_fernet")

ENV_MAP = {
    "gemini": "GEMINI_API_KEY",
    "elevenlabs": "ELEVENLABS_API_KEY",
    "fal": "FAL_KEY",
    "upload_post": "UPLOAD_POST_API_KEY",
}


def _ensure_dir():
    os.makedirs(CONFIG_DIR, exist_ok=True)


def _fernet():
    _ensure_dir()
    if os.path.exists(KEY_PATH):
        with open(KEY_PATH, "rb") as f:
            raw = f.read().strip()
        if raw:
            return Fernet(raw)
    key = Fernet.generate_key()
    with open(KEY_PATH, "wb") as f:
        f.write(key)
    try:
        os.chmod(KEY_PATH, 0o600)
    except OSError:
        pass
    return Fernet(key)


def _encrypt(val: str) -> str:
    return _fernet().encrypt(val.encode("utf-8")).decode("ascii") if val else ""


def _decrypt(tok: str) -> str:
    if not tok:
        return ""
    try:
        return _fernet().decrypt(tok.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError, TypeError):
        return ""


def _load() -> dict:
    if not os.path.exists(STORE_PATH):
        return {}
    try:
        with open(STORE_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save(data: dict):
    _ensure_dir()
    tmp = STORE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, STORE_PATH)
    try:
        os.chmod(STORE_PATH, 0o600)
    except OSError:
        pass


def _mask(val: str) -> str:
    if not val:
        return ""
    if len(val) <= 10:
        return val[:2] + "…" + val[-2:]
    return val[:6] + "…" + val[-4:]


def get_key(name: str) -> str:
    """Resolve a self-hosted key: saved .config/local_keys.json wins, else .env."""
    if name not in ENV_MAP:
        return ""
    store = _load()
    saved = _decrypt(store.get(f"{name}_enc") or "").strip()
    if saved:
        return saved
    return (os.environ.get(ENV_MAP[name]) or "").strip()


def get_status() -> dict:
    """Safe per-provider status summary (no plaintext keys ever returned)."""
    store = _load()
    out = {}
    for name, env_var in ENV_MAP.items():
        saved = _decrypt(store.get(f"{name}_enc") or "").strip()
        env_val = (os.environ.get(env_var) or "").strip()
        effective = saved or env_val
        out[name] = {
            "configured": bool(effective),
            "source": "saved" if saved else ("env" if env_val else None),
            "preview": _mask(effective),
        }
    return out


def set_keys(updates: dict) -> dict:
    """Persist non-empty keys encrypted; empty string clears the saved override."""
    store = _load()
    for name, val in (updates or {}).items():
        if name not in ENV_MAP or val is None:
            continue
        cleaned = str(val).strip()
        if cleaned:
            store[f"{name}_enc"] = _encrypt(cleaned)
        else:
            store.pop(f"{name}_enc", None)
    _save(store)
    return get_status()
