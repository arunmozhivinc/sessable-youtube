"""Direct YouTube OAuth 2.0 + resumable upload helper (self-hosted mode).

Uses only the standard library, httpx, and cryptography (already installed in
the backend image) so no extra dependencies or Docker rebuild are needed.
Credentials and OAuth tokens are stored encrypted under .config/ (gitignored)
and are never exposed by status endpoints or forwarded to pipeline children.
"""

import json
import os
import secrets
import time
from urllib.parse import urlencode, urlparse

import httpx
from cryptography.fernet import Fernet, InvalidToken

CONFIG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".config")
STORE_PATH = os.path.join(CONFIG_DIR, "youtube_oauth.json")
KEY_PATH = os.path.join(CONFIG_DIR, ".youtube_key")

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
YOUTUBE_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels"
YOUTUBE_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/videos"

SCOPES = (
    "https://www.googleapis.com/auth/youtube.upload "
    "https://www.googleapis.com/auth/youtube.readonly"
)
VALID_PRIVACY = ("private", "unlisted", "public")
STATE_TTL_SECONDS = 900
UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024  # 4 MiB (multiple of 256 KiB)

# Pending OAuth CSRF states: state -> {created, redirect_uri, return_origin}
_pending_states: dict = {}


class YouTubeError(RuntimeError):
    """User-facing YouTube OAuth or upload failure."""

    def __init__(self, message, status_code=400):
        super().__init__(message)
        self.status_code = status_code


def _ensure_config_dir():
    os.makedirs(CONFIG_DIR, exist_ok=True)


def _get_fernet():
    _ensure_config_dir()
    if os.path.exists(KEY_PATH):
        with open(KEY_PATH, "rb") as f:
            key = f.read().strip()
        if key:
            return Fernet(key)
    key = Fernet.generate_key()
    with open(KEY_PATH, "wb") as f:
        f.write(key)
    try:
        os.chmod(KEY_PATH, 0o600)
    except OSError:
        pass
    return Fernet(key)


def _encrypt(value: str) -> str:
    if not value:
        return ""
    return _get_fernet().encrypt(value.encode("utf-8")).decode("ascii")


def _decrypt(token: str) -> str:
    if not token:
        return ""
    try:
        return _get_fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError, TypeError):
        return ""


def _load_store() -> dict:
    if not os.path.exists(STORE_PATH):
        return {}
    try:
        with open(STORE_PATH, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_store(data: dict):
    _ensure_config_dir()
    tmp = STORE_PATH + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
    os.replace(tmp, STORE_PATH)
    try:
        os.chmod(STORE_PATH, 0o600)
    except OSError:
        pass


def _credentials(store=None):
    store = _load_store() if store is None else store
    env_id = os.environ.get("YOUTUBE_CLIENT_ID", "").strip()
    env_secret = os.environ.get("YOUTUBE_CLIENT_SECRET", "").strip()
    client_id = (store.get("client_id") or "").strip() or env_id
    client_secret = _decrypt(store.get("client_secret_enc") or "") or env_secret
    return client_id, client_secret


def _preview_id(client_id: str) -> str:
    if not client_id:
        return ""
    if len(client_id) <= 18:
        return client_id[:4] + "…" + client_id[-4:]
    return client_id[:12] + "…" + client_id[-12:]


def resolve_redirect_uri(base_url: str = "") -> str:
    explicit = os.environ.get("YOUTUBE_REDIRECT_URI", "").strip()
    if explicit:
        return explicit
    pub = os.environ.get("PUBLIC_API_URL", "").strip().rstrip("/")
    if pub:
        return f"{pub}/api/youtube/callback"
    if base_url:
        parsed = urlparse(base_url)
        # Inside Docker, Vite's changeOrigin proxy rewrites Host to "backend".
        if parsed.hostname and parsed.hostname not in ("backend", "openshorts-backend", "0.0.0.0"):
            return f"{parsed.scheme}://{parsed.netloc}/api/youtube/callback"
    return "http://localhost:8000/api/youtube/callback"


def sanitize_return_origin(origin: str = "") -> str:
    fallback = os.environ.get("FRONTEND_URL", "").strip().rstrip("/") or "http://localhost:5175"
    cand = (origin or "").strip().rstrip("/")
    if not cand:
        return fallback
    try:
        p = urlparse(cand)
        fb = urlparse(fallback)
        if p.scheme in ("http", "https") and p.hostname in ("localhost", "127.0.0.1"):
            return f"{p.scheme}://{p.netloc}"
        if p.scheme == fb.scheme and p.netloc == fb.netloc:
            return f"{p.scheme}://{p.netloc}"
    except Exception:
        pass
    return fallback


def get_status(base_url: str = "") -> dict:
    store = _load_store()
    client_id, client_secret = _credentials(store)
    refresh = _decrypt(store.get("refresh_token_enc") or "")
    channel = store.get("channel") if isinstance(store.get("channel"), dict) else None
    privacy = store.get("default_privacy")
    if privacy not in VALID_PRIVACY:
        privacy = "private"
    return {
        "configured": bool(client_id and client_secret),
        "has_client_id": bool(client_id),
        "has_client_secret": bool(client_secret),
        "client_id_preview": _preview_id(client_id),
        "connected": bool(client_id and client_secret and refresh),
        "channel": channel if refresh else None,
        "default_privacy": privacy,
        "redirect_uri": resolve_redirect_uri(base_url),
    }


def save_config(*, client_id=None, client_secret=None, default_privacy=None, base_url="") -> dict:
    store = _load_store()
    if client_id is not None:
        cid = str(client_id).strip()
        if cid:
            store["client_id"] = cid
        else:
            store.pop("client_id", None)
    if client_secret is not None:
        sec = str(client_secret).strip()
        if sec:
            store["client_secret_enc"] = _encrypt(sec)
    if default_privacy is not None:
        priv = str(default_privacy).strip().lower()
        if priv not in VALID_PRIVACY:
            raise YouTubeError(f"default_privacy must be one of: {', '.join(VALID_PRIVACY)}", 400)
        store["default_privacy"] = priv
    _save_store(store)
    return get_status(base_url=base_url)


def _prune_states():
    now = time.time()
    expired = [k for k, v in _pending_states.items() if now - v["created"] > STATE_TTL_SECONDS]
    for k in expired:
        _pending_states.pop(k, None)


def build_auth_url(*, base_url: str = "", return_origin: str = "") -> str:
    client_id, client_secret = _credentials()
    if not client_id or not client_secret:
        raise YouTubeError("Save your Google OAuth Client ID and Client Secret first.", 400)
    _prune_states()
    state = secrets.token_urlsafe(32)
    redirect_uri = resolve_redirect_uri(base_url)
    _pending_states[state] = {
        "created": time.time(),
        "redirect_uri": redirect_uri,
        "return_origin": sanitize_return_origin(return_origin),
    }
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": SCOPES,
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def pop_state_origin(state: str) -> str:
    entry = _pending_states.pop(state or "", None)
    return (entry or {}).get("return_origin") or sanitize_return_origin("")


async def exchange_code(code: str, state: str) -> tuple[str, dict]:
    """Exchange OAuth callback code for tokens and return (return_origin, channel)."""
    _prune_states()
    entry = _pending_states.pop(state or "", None)
    if not entry:
        raise YouTubeError("OAuth state expired or invalid. Please click Connect YouTube again.", 400)
    return_origin = entry["return_origin"]
    redirect_uri = entry["redirect_uri"]

    client_id, client_secret = _credentials()
    if not client_id or not client_secret:
        raise YouTubeError("YouTube OAuth credentials are missing.", 400)

    async with httpx.AsyncClient(timeout=30.0) as client:
        tok_resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
        )
        if tok_resp.status_code != 200:
            detail = _google_error_message(tok_resp)
            raise YouTubeError(f"Token exchange failed: {detail}", 400)
        tok = tok_resp.json()
        access_token = tok.get("access_token") or ""
        refresh_token = tok.get("refresh_token") or ""
        expires_in = int(tok.get("expires_in") or 3600)
        if not access_token:
            raise YouTubeError("Google did not return an access token.", 400)

        ch_resp = await client.get(
            YOUTUBE_CHANNELS_URL,
            params={"part": "snippet", "mine": "true"},
            headers={"Authorization": f"Bearer {access_token}"},
        )
        channel = {"id": "", "title": "YouTube Channel", "thumbnail": "", "customUrl": ""}
        if ch_resp.status_code == 200:
            items = (ch_resp.json() or {}).get("items") or []
            if items:
                sn = items[0].get("snippet") or {}
                thumbs = sn.get("thumbnails") or {}
                thumb = (thumbs.get("default") or thumbs.get("medium") or {}).get("url") or ""
                channel = {
                    "id": items[0].get("id") or "",
                    "title": sn.get("title") or "YouTube Channel",
                    "thumbnail": thumb,
                    "customUrl": sn.get("customUrl") or "",
                }

    store = _load_store()
    # Keep existing refresh token if Google omitted it on a repeat consent.
    if refresh_token:
        store["refresh_token_enc"] = _encrypt(refresh_token)
    elif not _decrypt(store.get("refresh_token_enc") or ""):
        raise YouTubeError(
            "Google did not return a refresh token. Remove this app in your Google account "
            "permissions and connect again.",
            400,
        )
    store["access_token_enc"] = _encrypt(access_token)
    store["expires_at"] = time.time() + max(60, expires_in - 60)
    store["channel"] = channel
    store.setdefault("default_privacy", "private")
    _save_store(store)
    return return_origin, channel


async def disconnect(clear_credentials: bool = False, base_url: str = "") -> dict:
    store = _load_store()
    token = _decrypt(store.get("refresh_token_enc") or "") or _decrypt(store.get("access_token_enc") or "")
    if token:
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                await client.post(GOOGLE_REVOKE_URL, params={"token": token})
        except Exception:
            pass
    for key in ("access_token_enc", "refresh_token_enc", "expires_at", "channel"):
        store.pop(key, None)
    if clear_credentials:
        store.pop("client_id", None)
        store.pop("client_secret_enc", None)
    _save_store(store)
    return get_status(base_url=base_url)


async def _get_valid_access_token() -> str:
    store = _load_store()
    access = _decrypt(store.get("access_token_enc") or "")
    expires_at = float(store.get("expires_at") or 0)
    if access and time.time() < expires_at:
        return access

    refresh = _decrypt(store.get("refresh_token_enc") or "")
    client_id, client_secret = _credentials(store)
    if not refresh or not client_id or not client_secret:
        raise YouTubeError("YouTube account is not connected. Connect it in Settings first.", 401)

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "refresh_token": refresh,
                "grant_type": "refresh_token",
            },
        )
        if resp.status_code != 200:
            detail = _google_error_message(resp)
            raise YouTubeError(f"YouTube session expired ({detail}). Please reconnect in Settings.", 401)
        tok = resp.json()
        access = tok.get("access_token") or ""
        if not access:
            raise YouTubeError("Failed to refresh YouTube access token.", 401)
        store["access_token_enc"] = _encrypt(access)
        store["expires_at"] = time.time() + max(60, int(tok.get("expires_in") or 3600) - 60)
        _save_store(store)
        return access


def _google_error_message(resp: httpx.Response) -> str:
    try:
        data = resp.json()
        if isinstance(data.get("error"), dict):
            return data["error"].get("message") or f"HTTP {resp.status_code}"
        return data.get("error_description") or data.get("error") or f"HTTP {resp.status_code}"
    except Exception:
        return (resp.text or f"HTTP {resp.status_code}")[:300]


async def _iter_file(path: str):
    with open(path, "rb") as f:
        while True:
            chunk = f.read(UPLOAD_CHUNK_BYTES)
            if not chunk:
                break
            yield chunk


async def upload_video(
    *,
    file_path: str,
    title: str,
    description: str = "",
    privacy_status: str = None,
    tags=None,
    is_short: bool = False,
    category_id: str = "24",  # Entertainment
) -> dict:
    """Upload a local MP4 to the connected YouTube channel via resumable upload."""
    if not os.path.isfile(file_path):
        raise YouTubeError("Clip video file not found on disk.", 404)
    file_size = os.path.getsize(file_path)
    if file_size <= 0:
        raise YouTubeError("Clip video file is empty.", 400)

    store = _load_store()
    privacy = (privacy_status or store.get("default_privacy") or "private").strip().lower()
    if privacy not in VALID_PRIVACY:
        privacy = "private"

    clean_title = " ".join((title or "Untitled Clip").split()).strip()[:100] or "Untitled Clip"
    clean_desc = (description or "").strip()[:5000]
    clean_tags = [str(t).strip().lstrip("#") for t in (tags or []) if str(t).strip()]
    if is_short and "#shorts" not in clean_desc.lower() and "#shorts" not in clean_title.lower():
        if len(clean_desc) + 9 <= 5000:
            clean_desc = f"{clean_desc}\n\n#Shorts".strip()
        if not any(t.lower() == "shorts" for t in clean_tags):
            clean_tags.append("Shorts")

    metadata = {
        "snippet": {
            "title": clean_title,
            "description": clean_desc,
            "categoryId": str(category_id or "24"),
        },
        "status": {
            "privacyStatus": privacy,
            "selfDeclaredMadeForKids": False,
        },
    }
    if clean_tags:
        metadata["snippet"]["tags"] = clean_tags[:20]

    access_token = await _get_valid_access_token()
    timeout = httpx.Timeout(connect=30.0, read=600.0, write=600.0, pool=30.0)
    async with httpx.AsyncClient(timeout=timeout) as client:
        init_resp = await client.post(
            YOUTUBE_UPLOAD_URL,
            params={"uploadType": "resumable", "part": "snippet,status"},
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json; charset=UTF-8",
                "X-Upload-Content-Length": str(file_size),
                "X-Upload-Content-Type": "video/mp4",
            },
            json=metadata,
        )
        if init_resp.status_code not in (200, 201):
            raise YouTubeError(
                f"YouTube upload init failed: {_google_error_message(init_resp)}",
                init_resp.status_code if 400 <= init_resp.status_code < 500 else 502,
            )
        upload_url = init_resp.headers.get("location")
        if not upload_url:
            raise YouTubeError("YouTube did not return a resumable upload URL.", 502)

        put_resp = await client.put(
            upload_url,
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Length": str(file_size),
                "Content-Type": "video/mp4",
            },
            content=_iter_file(file_path),
        )
        if put_resp.status_code not in (200, 201):
            raise YouTubeError(
                f"YouTube upload failed: {_google_error_message(put_resp)}",
                put_resp.status_code if 400 <= put_resp.status_code < 500 else 502,
            )
        body = put_resp.json()
        video_id = body.get("id") or ""
        actual_privacy = ((body.get("status") or {}).get("privacyStatus") or privacy).lower()
        return {
            "success": True,
            "video_id": video_id,
            "url": f"https://www.youtube.com/watch?v={video_id}" if video_id else "",
            "studio_url": f"https://studio.youtube.com/video/{video_id}/edit" if video_id else "",
            "privacy_status": actual_privacy,
            "uploaded_at": int(time.time()),
        }
