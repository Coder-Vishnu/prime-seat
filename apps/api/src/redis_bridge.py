"""
apps/api/src/redis_bridge.py
Unified Redis client factory supporting Upstash REST (HTTPS port 443, firewall-safe)
and native redis-py (redis:// / rediss://) with an identical synchronous API.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple
import httpx

try:
    import redis as redis_lib
except ImportError:
    redis_lib = None  # type: ignore

logger = logging.getLogger("PrimeSeatRedis")

DEFAULT_ENV_LOCAL_PATH = Path(__file__).resolve().parents[3] / "apps" / "web" / ".env.local"


def load_env_map(env_path: Optional[Path] = None) -> Dict[str, str]:
    """Reads key-value environment variables from apps/web/.env.local if present."""
    target = env_path or DEFAULT_ENV_LOCAL_PATH
    env_vars: Dict[str, str] = {}
    if target.exists():
        with open(target, "r", encoding="utf-8") as f:
            for line in f:
                stripped = line.strip()
                if stripped and not stripped.startswith("#") and "=" in stripped:
                    k, v = stripped.split("=", 1)
                    env_vars[k.strip()] = v.strip().strip("'\"")
    return env_vars


class UpstashRestRedis:
    """
    Synchronous redis-py-compatible client backed by Upstash Redis REST (HTTPS port 443).
    Avoids raw non-HTTP ports (e.g. 16911) blocked on campus/public Wi-Fi and connection caps.
    """

    def __init__(self, rest_url: str, rest_token: str, timeout_sec: float = 6.0):
        self.rest_url = rest_url.rstrip("/")
        self.rest_token = rest_token
        self._client = httpx.Client(
            timeout=timeout_sec,
            headers={
                "Authorization": f"Bearer {self.rest_token}",
                "Content-Type": "application/json",
            },
        )

    def execute(self, *command_parts: Any) -> Any:
        """Executes one Redis command via Upstash POST / JSON array API."""
        resp = self._client.post(self.rest_url, json=list(command_parts))
        resp.raise_for_status()
        payload = resp.json()
        if isinstance(payload, dict) and payload.get("error"):
            raise RuntimeError(f"Upstash Redis error: {payload['error']}")
        return payload.get("result") if isinstance(payload, dict) else payload

    def ping(self) -> bool:
        return str(self.execute("PING")).upper() == "PONG"

    def get(self, key: str) -> Optional[str]:
        val = self.execute("GET", key)
        return str(val) if val is not None else None

    def set(self, key: str, value: Any, ex: Optional[int] = None) -> bool:
        if ex is not None and int(ex) > 0:
            self.execute("SET", key, value, "EX", int(ex))
        else:
            self.execute("SET", key, value)
        return True

    def delete(self, *keys: str) -> int:
        if not keys:
            return 0
        return int(self.execute("DEL", *keys) or 0)

    def keys(self, pattern: str) -> List[str]:
        res = self.execute("KEYS", pattern)
        return [str(k) for k in res] if isinstance(res, list) else []

    def mget(self, keys: Iterable[str]) -> List[Optional[str]]:
        key_list = list(keys)
        if not key_list:
            return []
        res = self.execute("MGET", *key_list)
        if not isinstance(res, list):
            return [None] * len(key_list)
        return [str(item) if item is not None else None for item in res]

    def sadd(self, key: str, *members: str) -> int:
        if not members:
            return 0
        return int(self.execute("SADD", key, *members) or 0)

    def srem(self, key: str, *members: str) -> int:
        if not members:
            return 0
        return int(self.execute("SREM", key, *members) or 0)

    def smembers(self, key: str) -> Set[str]:
        res = self.execute("SMEMBERS", key)
        return {str(m) for m in res} if isinstance(res, list) else set()

    def hset(self, key: str, field: str, value: Any) -> int:
        return int(self.execute("HSET", key, field, value) or 0)

    def hgetall(self, key: str) -> Dict[str, str]:
        res = self.execute("HGETALL", key)
        if isinstance(res, dict):
            return {str(k): str(v) for k, v in res.items()}
        if isinstance(res, list):
            return {str(res[i]): str(res[i + 1]) for i in range(0, len(res) - 1, 2)}
        return {}

    def hdel(self, key: str, *fields: str) -> int:
        if not fields:
            return 0
        return int(self.execute("HDEL", key, *fields) or 0)

    def hlen(self, key: str) -> int:
        return int(self.execute("HLEN", key) or 0)

    def lpush(self, key: str, *values: Any) -> int:
        if not values:
            return 0
        return int(self.execute("LPUSH", key, *values) or 0)

    def lpop(self, key: str) -> Optional[str]:
        val = self.execute("LPOP", key)
        return str(val) if val is not None else None

    def rpop(self, key: str) -> Optional[str]:
        val = self.execute("RPOP", key)
        return str(val) if val is not None else None

    def llen(self, key: str) -> int:
        return int(self.execute("LLEN", key) or 0)

    def close(self) -> None:
        try:
            self._client.close()
        except Exception:
            pass


def resolve_redis_config(
    redis_url: str = "",
    rest_url: str = "",
    rest_token: str = "",
    env_vars: Optional[Dict[str, str]] = None,
) -> Tuple[str, str, str]:
    """Resolves Upstash REST (HTTPS 443) and native Redis URI from explicit args, OS env, or .env.local."""
    env = env_vars if env_vars is not None else load_env_map()

    resolved_rest_url = (
        rest_url
        or (redis_url if redis_url.startswith("http") else "")
        or os.getenv("UPSTASH_REDIS_REST_URL")
        or os.getenv("KV_REST_API_URL")
        or env.get("UPSTASH_REDIS_REST_URL")
        or env.get("KV_REST_API_URL")
        or ""
    ).rstrip("/")

    resolved_rest_token = (
        rest_token
        or os.getenv("UPSTASH_REDIS_REST_TOKEN")
        or os.getenv("KV_REST_API_TOKEN")
        or env.get("UPSTASH_REDIS_REST_TOKEN")
        or env.get("KV_REST_API_TOKEN")
        or ""
    )

    resolved_native_url = (
        (redis_url if redis_url.startswith("redis") else "")
        or os.getenv("REDIS_URL")
        or env.get("REDIS_URL")
        or ""
    ).rstrip("/")

    return resolved_rest_url, resolved_rest_token, resolved_native_url


def create_redis_client_from_env(
    redis_url: str = "",
    rest_url: str = "",
    rest_token: str = "",
    env_vars: Optional[Dict[str, str]] = None,
) -> Tuple[Optional[Any], str]:
    """
    Connects using Upstash HTTPS REST (port 443) first when configured, falling back to
    native redis-py (redis:// / rediss://) with health checks enabled.
    Returns (client, transport_label).
    """
    r_url, r_token, native_url = resolve_redis_config(
        redis_url=redis_url,
        rest_url=rest_url,
        rest_token=rest_token,
        env_vars=env_vars,
    )

    if r_url.startswith("http") and r_token and "[SENSITIVE]" not in r_url:
        client = UpstashRestRedis(r_url, r_token)
        client.ping()
        return client, f"Upstash HTTPS REST ({r_url})"

    if native_url.startswith(("redis://", "rediss://")) and redis_lib is not None and "[SENSITIVE]" not in native_url:
        client = redis_lib.from_url(
            native_url,
            socket_timeout=5.0,
            socket_connect_timeout=5.0,
            health_check_interval=30,
        )
        client.ping()
        return client, f"Native Redis ({native_url.split('@')[-1]})"

    return None, "unconfigured"
