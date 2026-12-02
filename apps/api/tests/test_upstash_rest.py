"""
apps/api/tests/test_upstash_rest.py
Unit tests verifying Upstash HTTPS REST (port 443) Redis compatibility across daemon & FastAPI.
"""

from __future__ import annotations

import json
import fnmatch
from typing import Any, Dict, List, Optional
import httpx
import pytest

from redis_bridge import UpstashRestRedis, create_redis_client_from_env


class _FakeUpstashTransport:
    """In-memory Upstash REST / JSON command server simulator."""

    def __init__(self) -> None:
        self.kv: Dict[str, str] = {}
        self.sets: Dict[str, List[str]] = {}
        self.hashes: Dict[str, Dict[str, str]] = {}
        self.lists: Dict[str, List[str]] = {}
        self.commands_seen: List[List[Any]] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        assert request.headers.get("Authorization") == "Bearer test_token"
        cmd = json.loads(request.content.decode("utf-8"))
        self.commands_seen.append(cmd)
        op = str(cmd[0]).upper()

        if op == "PING":
            return httpx.Response(200, json={"result": "PONG"})
        if op == "SET":
            self.kv[cmd[1]] = str(cmd[2])
            return httpx.Response(200, json={"result": "OK"})
        if op == "GET":
            return httpx.Response(200, json={"result": self.kv.get(cmd[1])})
        if op == "DEL":
            deleted = sum(1 for k in cmd[1:] if self.kv.pop(k, None) is not None or self.hashes.pop(k, None) is not None)
            return httpx.Response(200, json={"result": deleted})
        if op == "KEYS":
            all_k = sorted(set(self.kv.keys()) | set(self.hashes.keys()) | set(self.sets.keys()))
            return httpx.Response(200, json={"result": [k for k in all_k if fnmatch.fnmatch(k, cmd[1])]})
        if op == "MGET":
            return httpx.Response(200, json={"result": [self.kv.get(k) for k in cmd[1:]]})
        if op == "SADD":
            s = self.sets.setdefault(cmd[1], [])
            added = 0
            for m in cmd[2:]:
                if str(m) not in s:
                    s.append(str(m))
                    added += 1
            return httpx.Response(200, json={"result": added})
        if op == "SREM":
            s = self.sets.get(cmd[1], [])
            removed = 0
            for m in cmd[2:]:
                if str(m) in s:
                    s.remove(str(m))
                    removed += 1
            return httpx.Response(200, json={"result": removed})
        if op == "SMEMBERS":
            return httpx.Response(200, json={"result": list(self.sets.get(cmd[1], []))})
        if op == "HSET":
            h = self.hashes.setdefault(cmd[1], {})
            is_new = str(cmd[2]) not in h
            h[str(cmd[2])] = str(cmd[3])
            return httpx.Response(200, json={"result": 1 if is_new else 0})
        if op == "HGETALL":
            h = self.hashes.get(cmd[1], {})
            flat: List[str] = []
            for k, v in h.items():
                flat.extend([k, v])
            return httpx.Response(200, json={"result": flat})
        if op == "HDEL":
            h = self.hashes.get(cmd[1], {})
            removed = sum(1 for f in cmd[2:] if h.pop(str(f), None) is not None)
            return httpx.Response(200, json={"result": removed})
        if op == "HLEN":
            return httpx.Response(200, json={"result": len(self.hashes.get(cmd[1], {}))})
        if op == "LPUSH":
            lst = self.lists.setdefault(cmd[1], [])
            for v in cmd[2:]:
                lst.insert(0, str(v))
            return httpx.Response(200, json={"result": len(lst)})
        if op == "RPOP":
            lst = self.lists.get(cmd[1], [])
            return httpx.Response(200, json={"result": lst.pop() if lst else None})
        if op == "LLEN":
            return httpx.Response(200, json={"result": len(self.lists.get(cmd[1], []))})

        return httpx.Response(400, json={"error": f"Unsupported {op}"})


def test_upstash_rest_client_full_command_parity():
    sim = _FakeUpstashTransport()
    client = UpstashRestRedis("https://example-db.upstash.io", "test_token")
    client._client = httpx.Client(
        transport=httpx.MockTransport(sim.handler),
        headers={"Authorization": "Bearer test_token", "Content-Type": "application/json"},
    )

    assert client.ping() is True
    assert client.set("prime-seat:meta:hb", '{"status":"ONLINE"}', ex=300) is True
    assert client.get("prime-seat:meta:hb") == '{"status":"ONLINE"}'
    assert ["SET", "prime-seat:meta:hb", '{"status":"ONLINE"}', "EX", 300] in sim.commands_seen

    assert client.sadd("prime-seat:user:u1:alerts", "a1") == 1
    assert client.smembers("prime-seat:user:u1:alerts") == {"a1"}
    assert client.srem("prime-seat:user:u1:alerts", "a1") == 1

    assert client.hset("prime-seat:watchers:145280219", "E9", '{"alertId":"a1"}') == 1
    assert client.hlen("prime-seat:watchers:145280219") == 1
    assert client.hgetall("prime-seat:watchers:145280219") == {"E9": '{"alertId":"a1"}'}
    assert client.keys("prime-seat:watchers:*") == ["prime-seat:watchers:145280219"]
    assert client.hdel("prime-seat:watchers:145280219", "E9") == 1

    assert client.mget(["prime-seat:meta:hb", "missing"]) == ['{"status":"ONLINE"}', None]
    assert client.delete("prime-seat:meta:hb") == 1

    assert client.lpush("prime-seat:scrape-queue", "145280219") == 1
    assert client.llen("prime-seat:scrape-queue") == 1
    assert client.rpop("prime-seat:scrape-queue") == "145280219"
    assert client.rpop("prime-seat:scrape-queue") is None


def test_create_client_prefers_upstash_rest_over_native_port_16911(monkeypatch):
    sim = _FakeUpstashTransport()

    class _PatchedClient(httpx.Client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = httpx.MockTransport(sim.handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr("redis_bridge.httpx.Client", _PatchedClient)
    client, transport = create_redis_client_from_env(
        redis_url="rediss://default:secret@widefield-scarf-cobweb-47906.db.redis.io:16911",
        rest_url="https://example-db.upstash.io",
        rest_token="test_token",
        env_vars={},
    )
    assert isinstance(client, UpstashRestRedis)
    assert "Upstash HTTPS REST" in transport
