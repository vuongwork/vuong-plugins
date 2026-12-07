"""Source adapter for OneDrive (personal) and SharePoint / OneDrive for Business via Microsoft Graph.

This module is the ONLY place that talks to Microsoft. Everything else
(converter, git mirror, CLI) must depend only on the functions below.
"""
from __future__ import annotations

import base64
import json
import os
import sys
import time
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

import msal
import requests

GRAPH = "https://graph.microsoft.com/v1.0"
from .settings import STATE_DIR, config_file, raw_config

# "consumers" = personal Microsoft accounts (outlook.com / hotmail), the default.
# A company SharePoint: "organizations", or the tenant id / domain. Set "authority" in docsync.json.
LOGIN = "https://login.microsoftonline.com/"
# offline_access is added by MSAL automatically.
SCOPES = ["Files.Read.All", "User.Read"]

TOKEN_CACHE = STATE_DIR / "token_cache.json"


def _client_id() -> str:
    cid = os.environ.get("DOCSYNC_CLIENT_ID")
    if cid:
        return cid
    cid = raw_config().get("client_id")
    if cid:
        return cid
    sys.exit(f"Missing client id: set DOCSYNC_CLIENT_ID or create {config_file()}")


def _authority() -> str:
    return LOGIN + (os.environ.get("DOCSYNC_AUTHORITY") or raw_config().get("authority") or "consumers")


def _share_id(url: str) -> str:
    """A sharing / browser link -> Graph share id (u!<base64url without padding>)."""
    return "u!" + base64.urlsafe_b64encode(url.encode()).decode().rstrip("=")


class Graph:
    def __init__(self) -> None:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        self._cache = msal.SerializableTokenCache()
        if TOKEN_CACHE.exists():
            self._cache.deserialize(TOKEN_CACHE.read_text(encoding="utf-8"))
        self._app = msal.PublicClientApplication(
            _client_id(), authority=_authority(), token_cache=self._cache
        )
        self._session = requests.Session()
        self.base = "/me/drive"   # switched to /drives/<id> when the folder is a SharePoint link

    # ---------- auth ----------
    def _save_cache(self) -> None:
        if self._cache.has_state_changed:
            TOKEN_CACHE.write_text(self._cache.serialize(), encoding="utf-8")
            try:
                os.chmod(TOKEN_CACHE, 0o600)
            except OSError:
                pass

    def token(self) -> str:
        result = None
        accounts = self._app.get_accounts()
        if accounts:
            result = self._app.acquire_token_silent(SCOPES, account=accounts[0])
        if not result and (os.environ.get("CI") or not sys.stdin.isatty()):
            # a scheduled job cannot show a login code to anyone: fail loudly instead of waiting
            sys.exit("Not signed in to Microsoft on this machine (or the sign-in expired).\n"
                     f"Sign in once, as the user that runs the job: docs whoami   (token cache: {TOKEN_CACHE})")
        if not result:
            flow = self._app.initiate_device_flow(scopes=SCOPES)
            if "user_code" not in flow:
                sys.exit(f"Device flow failed: {json.dumps(flow, indent=2)}")
            print(flow["message"], flush=True)
            result = self._app.acquire_token_by_device_flow(flow)
        if "access_token" not in result:
            sys.exit(f"Login failed: {result.get('error')}: {result.get('error_description')}")
        self._save_cache()
        return result["access_token"]

    def logout(self) -> None:
        if TOKEN_CACHE.exists():
            TOKEN_CACHE.unlink()

    # ---------- http ----------
    def _req(self, method: str, url: str, **kw) -> requests.Response:
        if not url.startswith("http"):
            url = GRAPH + url
        for attempt in range(5):
            r = self._session.request(
                method, url, headers={"Authorization": f"Bearer {self.token()}"}, **kw
            )
            if r.status_code in (429, 503, 504):  # throttling
                time.sleep(int(r.headers.get("Retry-After", 2 ** attempt)))
                continue
            if r.status_code >= 400:
                raise RuntimeError(f"{method} {url} -> {r.status_code}: {r.text[:500]}")
            return r
        raise RuntimeError(f"{method} {url} -> still throttled")

    def get(self, url: str) -> dict:
        return self._req("GET", url).json()

    def get_all(self, url: str) -> list[dict]:
        items: list[dict] = []
        while url:
            data = self.get(url)
            items += data.get("value", [])
            url = data.get("@odata.nextLink")
        return items

    # ---------- adapter API ----------
    def me(self) -> dict:
        return self.get("/me")

    def item_by_path(self, path: str) -> dict:
        """A folder/file: a path in my OneDrive, or a link copied from SharePoint / OneDrive."""
        path = path.strip()
        if path.startswith("http"):
            try:
                item = self.get(f"/shares/{_share_id(path)}/driveItem")
            except RuntimeError as e:
                if ".sharepoint.com" not in urlparse(path).netloc:
                    raise
                item = self._sharepoint_item(path, e)
            self.base = f"/drives/{item['parentReference']['driveId']}"
            return item
        path = path.strip("/")
        if not path:
            return self.get(f"{self.base}/root")
        return self.get(f"{self.base}/root:/{quote(path)}")

    def _sharepoint_item(self, url: str, why: Exception) -> dict:
        """Fallback for a SharePoint browser link: https://<host>/sites/<site>/<library>/<folder>
        or .../Forms/AllItems.aspx?id=/sites/<site>/<library>/<folder>  ->  site -> library (drive) -> folder."""
        u = urlparse(url)
        rel = unquote(parse_qs(u.query).get("id", [""])[0] or u.path).rstrip("/")
        parts = rel.strip("/").split("/")
        if len(parts) < 3 or parts[0] not in ("sites", "teams"):
            raise RuntimeError(f"Cannot open this SharePoint link: {url} ({why})")
        site = self.get(f"/sites/{u.netloc}:/{parts[0]}/{quote(parts[1])}")
        for d in self.get_all(f"/sites/{site['id']}/drives"):
            lib = unquote(urlparse(d.get("webUrl", "")).path).rstrip("/")
            if rel == lib or rel.startswith(lib + "/"):
                rest = rel[len(lib):].strip("/")
                return self.get(f"/drives/{d['id']}/root" + (f":/{quote(rest)}" if rest else ""))
        raise RuntimeError(f"No document library of site {parts[1]} matches {rel} ({why})")

    def list_children(self, path: str = "") -> list[dict]:
        item = self.item_by_path(path)
        return self.get_all(f"{self.base}/items/{item['id']}/children")

    def list_files(self, folder: str, exts=None) -> list[tuple[str, dict]]:
        """All files of the kinds docsync follows under folder (recursive) -> [(relative path, item)]."""
        from .kinds import SUFFIXES
        exts = exts or SUFFIXES
        out: list[tuple[str, dict]] = []

        def walk(item_id: str, prefix: str):
            for it in self.get_all(f"{self.base}/items/{item_id}/children"):
                rel = f"{prefix}/{it['name']}" if prefix else it["name"]
                if "folder" in it:
                    walk(it["id"], rel)
                elif it["name"].lower().endswith(exts) and not it["name"].startswith("~$"):
                    out.append((rel, it))
        root = self.item_by_path(folder)
        # documents are named after the folder: "DD/(SCR001) Login"
        walk(root["id"], root["name"] if folder.strip().startswith("http") else folder.strip("/"))
        return sorted(out)

    def list_versions(self, item_id: str) -> list[dict]:
        """Oldest first. Each has id, lastModifiedDateTime, lastModifiedBy, size."""
        versions = self.get_all(f"{self.base}/items/{item_id}/versions")
        return sorted(versions, key=lambda v: v["lastModifiedDateTime"])

    def download_version(self, item_id: str, version_id: str, current: bool) -> bytes:
        # The current version is not always downloadable via /versions/{id}/content.
        if current:
            return self._req("GET", f"{self.base}/items/{item_id}/content").content
        return self._req("GET", f"{self.base}/items/{item_id}/versions/{version_id}/content").content

    def download_pdf(self, item_id: str) -> bytes:
        """Latest version rendered by Microsoft's own Office engine."""
        return self._req("GET", f"{self.base}/items/{item_id}/content?format=pdf").content

    def delta(self, delta_link: str | None) -> tuple[list[dict], str]:
        """Changed items since delta_link (None = full listing). Returns (items, new_delta_link)."""
        url = delta_link or f"{self.base}/root/delta"
        items: list[dict] = []
        while True:
            data = self.get(url)
            items += data.get("value", [])
            if "@odata.nextLink" in data:
                url = data["@odata.nextLink"]
            else:
                return items, data["@odata.deltaLink"]


def author_of(version: dict) -> str:
    by = version.get("lastModifiedBy", {}).get("user", {})
    return by.get("displayName") or by.get("email") or by.get("id") or "unknown"
