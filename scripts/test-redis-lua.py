#!/usr/bin/env python3
"""Run production Redis Lua against a disposable, isolated Redis instance."""
import concurrent.futures
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = (ROOT / "web/src/lib/command-store.ts").read_text(encoding="utf-8")
PORT = os.environ.get("REDIS_PORT", "6389")
CLI = os.environ.get("REDIS_CLI", "redis-cli")
SERVER = os.environ.get("REDIS_SERVER", "redis-server")
DEVICE = "remote-pc-device"
server_process = None
server_dir = None


def script(name):
    match = re.search(rf"(?:export )?const {re.escape(name)} = `([\s\S]*?)`;", SOURCE)
    if not match:
        raise RuntimeError(f"Missing production Lua: {name}")
    return match.group(1)


ENQUEUE = script("enqueueCommandScript")
CANCEL = script("cancelScript")
POLL = script("pollScript")
ACK = script("ackScript")
WINDOWS_HEARTBEAT = script("windowsHeartbeatScript")


def call(*args, check=True):
    result = subprocess.run([CLI, "-h", "127.0.0.1", "-p", PORT, "--raw", *map(str, args)], text=True, capture_output=True)
    if check and result.returncode:
        raise RuntimeError(result.stderr.strip() or f"redis-cli exited {result.returncode}")
    return result.stdout.strip()


def evaluate(lua, keys, args):
    return call("EVAL", lua, len(keys), *keys, *args)


def start_redis():
    global server_process
    server_process = subprocess.Popen([SERVER, "--port", PORT, "--bind", "127.0.0.1", "--protected-mode", "yes",
        "--save", "60", "1", "--dir", str(server_dir), "--dbfilename", "dump.rdb", "--appendonly", "no", "--logfile", ""],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(100):
        if server_process.poll() is not None:
            raise RuntimeError("isolated redis-server exited during startup")
        try:
            if call("PING") == "PONG": return
        except Exception:
            time.sleep(0.1)
    raise RuntimeError("isolated redis-server did not become ready")


def stop_redis():
    global server_process
    if server_process is not None and server_process.poll() is None:
        try: call("SHUTDOWN", "SAVE", check=False)
        except Exception: pass
        try: server_process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server_process.terminate(); server_process.wait(timeout=5)
    server_process = None


def expect(condition, label):
    if not condition: raise AssertionError(label)
    print(f"PASS {label}")


def new_command(command_id, connection="generation-a", expires_at=None):
    now = int(time.time() * 1000)
    return {"id": command_id, "deviceId": DEVICE, "action": "power_press", "createdAt": now,
            "expiresAt": expires_at if expires_at is not None else now + 15_000,
            "status": "Pending", "updatedAt": now, "connectionId": connection}


def enqueue(command, idempotency="idem:one", connection="generation-a"):
    call("SET", "rpc:device:heartbeat", json.dumps({"connectionId": connection, "lastSeen": int(time.time() * 1000)}))
    keys = [idempotency, "rpc:rate:test", f"rpc:command:{command['id']}", "rpc:commands:pending", "rpc:events",
            "rpc:windows:heartbeat", "rpc:power:press-cooldown", "rpc:device:heartbeat"]
    return json.loads(evaluate(ENQUEUE, keys, [json.dumps(command), 604800, command["createdAt"]]))


def poll(command_id, connection="generation-a", nonce=None):
    now = int(time.time() * 1000)
    nonce = nonce or command_id
    heartbeat = {"connectionId": connection, "firmware": "test", "mqtt": {}}
    keys = [f"nonce:{nonce}", "rpc:device:heartbeat", "rpc:commands:pending", "rpc:events", "rpc:commands:inflight",
            f"rate:{nonce}", f"rpc:command:{command_id}"]
    return evaluate(POLL, keys, [now, json.dumps(heartbeat), DEVICE, 0, command_id])


def main():
    global server_dir
    if not shutil.which(CLI) or not shutil.which(SERVER):
        raise RuntimeError("Install redis-tools and redis-server locally (or use the CI Redis test job).")
    server_dir = tempfile.mkdtemp(prefix="remote-pc-redis-test-")
    try:
        start_redis()
        expect(call("PING") == "PONG", "isolated Redis is reachable")
        call("FLUSHDB")
        command = new_command("cmd-enqueue")
        queued = enqueue(command)
        expect(queued["ok"] and queued["command"]["connectionId"] == "generation-a", "enqueue binds command to current connection generation")
        duplicate = enqueue(new_command("cmd-unused"))
        expect(duplicate["duplicate"] and duplicate["command"]["id"] == "cmd-enqueue", "same idempotency key returns existing command")

        call("FLUSHDB"); command = new_command("cmd-expired", expires_at=int(time.time() * 1000) - 1); enqueue(command)
        poll(command["id"])
        result = json.loads(call("GET", f"rpc:command:{command['id']}"))
        expect(result["status"] == "Expired", "expired command is not delivered")
        call("FLUSHDB"); command = new_command("cmd-reconnect", "old-generation"); enqueue(command, connection="old-generation")
        poll(command["id"], connection="new-generation")
        result = json.loads(call("GET", f"rpc:command:{command['id']}"))
        expect(result["status"] == "Expired", "new connection generation invalidates pending command")

        call("FLUSHDB"); command = new_command("cmd-replay"); enqueue(command)
        first = json.loads(poll(command["id"], nonce="same-nonce")); second = poll(command["id"], nonce="same-nonce")
        expect(first["command"]["status"] == "Received" and second == "REPLAY", "replayed poll nonce is rejected")

        call("FLUSHDB"); command = new_command("cmd-race"); enqueue(command)
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            replies = list(pool.map(lambda index: poll(command["id"], nonce=f"race-{index}"), range(8)))
        delivered = sum('"status":"Received"' in reply for reply in replies)
        expect(delivered == 1, "concurrent Redis Lua polls consume a command once")

        call("FLUSHDB"); command = new_command("cmd-cancel"); enqueue(command)
        cancelled = json.loads(evaluate(CANCEL, [f"rpc:command:{command['id']}", "rpc:commands:pending", "rpc:events"],
                                         [int(time.time() * 1000), 604800]))
        expect(cancelled["ok"] and cancelled["command"]["status"] == "Cancelled", "pending command cancellation is atomic")

        call("FLUSHDB"); command = new_command("cmd-ack"); enqueue(command); poll(command["id"], nonce="ack-poll")
        ack_keys = ["ack:nonce:one", f"rpc:command:{command['id']}", "rpc:events", "rpc:commands:inflight"]
        executing = json.loads(evaluate(ACK, ack_keys, ["Executing", int(time.time() * 1000), "test start", DEVICE]))
        duplicate_ack = evaluate(ACK, ack_keys, ["Executing", int(time.time() * 1000), "test start", DEVICE])
        expect(executing["ok"] and executing["command"]["status"] == "Executing" and duplicate_ack == "REPLAY",
               "acknowledgement transition is atomic and replay-safe")
        completed = json.loads(evaluate(ACK, ["ack:nonce:two", *ack_keys[1:]], ["Completed", int(time.time() * 1000), "test complete", DEVICE]))
        expect(completed["ok"] and completed["command"]["status"] == "Completed", "Executing to Completed transition is stored")

        call("FLUSHDB")
        heartbeat = {"kind": "heartbeat", "authTimestamp": 1000, "authNonce": "windows-n1", "lastSeen": 100000,
                     "uptimeSeconds": 10, "bootId": "boot-a"}
        stored = evaluate(WINDOWS_HEARTBEAT, ["rpc:windows:heartbeat"], [json.dumps(heartbeat)])
        stale = dict(heartbeat, authTimestamp=999, authNonce="windows-n2")
        rejected = evaluate(WINDOWS_HEARTBEAT, ["rpc:windows:heartbeat"], [json.dumps(stale)])
        expect(stored == "OK" and rejected == "STALE", "Windows heartbeat is accepted then older signed replay is rejected")

        call("FLUSHDB"); command = new_command("cmd-restart", "before-restart"); enqueue(command, connection="before-restart"); call("SAVE")
        stop_redis(); start_redis()
        poll(command["id"], connection="after-restart")
        recovered = json.loads(call("GET", f"rpc:command:{command['id']}"))
        expect(recovered["status"] == "Expired", "persisted command expires after device generation changes across restart")
        stop_redis()
        unreachable = subprocess.run([CLI, "-h", "127.0.0.1", "-p", PORT, "PING"], capture_output=True)
        expect(unreachable.returncode != 0, "Redis communication failure returns failure and cannot deliver a command")
        print("Redis Lua integration passed against a temporary local Redis instance.")
    finally:
        stop_redis()
        shutil.rmtree(server_dir, ignore_errors=True)


if __name__ == "__main__":
    try: main()
    except Exception as error:
        print(f"Redis integration failure: {error}", file=sys.stderr)
        raise
