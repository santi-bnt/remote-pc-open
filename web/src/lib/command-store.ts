import { createHash, randomUUID } from "node:crypto";
import { redis } from "@/lib/redis";
import { parseRedisJson } from "@/lib/redis-response";
import type { CommandAction, RemoteCommand, WindowsHeartbeat } from "@/lib/schemas";

const commandTtl = 7 * 24 * 60 * 60;
export const commandFreshnessMs = 15_000;
export const enqueueCommandScript = `
local previous = redis.call('GET', KEYS[1])
if previous then
  local decoded, previousCommand = pcall(cjson.decode, previous)
  if decoded and type(previousCommand) == 'table' then
    return cjson.encode({ok=true, command=previousCommand, duplicate=true})
  end
  -- Older deployments stored only the command ID here. Fail closed rather than
  -- resolving an undeclared dynamic Redis key or risking a repeated action.
  return cjson.encode({ok=false, reason='idempotency_uncertain'})
end
local count = redis.call('INCR', KEYS[2])
if count == 1 then redis.call('EXPIRE', KEYS[2], 60) end
if count > 5 then return cjson.encode({ok=false, reason='rate_limited'}) end
local command = cjson.decode(ARGV[1])
local deviceHeartbeatRaw = redis.call('GET', KEYS[8])
if deviceHeartbeatRaw then
  local deviceHeartbeat = cjson.decode(deviceHeartbeatRaw)
  command.connectionId = deviceHeartbeat.connectionId
else command.connectionId = cjson.null end
if command.action == 'power_press' then
  local windowsRaw = redis.call('GET', KEYS[6])
  if windowsRaw then
    local windows = cjson.decode(windowsRaw)
    if tonumber(windows.lastSeen) >= tonumber(ARGV[3]) - 90000 then
      return cjson.encode({ok=false, reason='computer_online'})
    end
    command.baselineBootId = windows.bootId
  else command.baselineBootId = cjson.null end
  -- A fresh idempotency key must not bypass the physical-actuation cooldown.
  -- Ten-minute cooldown exceeds the 15-second command freshness window and boot-confirmation wait.
  if redis.call('SET', KEYS[7], command.id, 'EX', 600, 'NX') == false then
    return cjson.encode({ok=false, reason='power_press_active'})
  end
end
local encoded = cjson.encode(command)
redis.call('SET', KEYS[1], encoded, 'EX', 600)
redis.call('SET', KEYS[3], encoded, 'EX', ARGV[2])
redis.call('ZADD', KEYS[4], command.createdAt, command.id)
redis.call('LPUSH', KEYS[5], encoded)
  redis.call('LTRIM', KEYS[5], 0, 199)
redis.call('EXPIRE', KEYS[5], 604800)
return cjson.encode({ok=true, command=command, duplicate=false})
`;

const cancelScript = `
local raw = redis.call('GET', KEYS[1])
if not raw then return cjson.encode({ok=false, reason='not_found'}) end
local command = cjson.decode(raw)
if command.status ~= 'Pending' then return cjson.encode({ok=false, reason='not_pending', command=command}) end
command.status = 'Cancelled'
command.updatedAt = tonumber(ARGV[1])
redis.call('SET', KEYS[1], cjson.encode(command), 'EX', ARGV[2])
redis.call('ZREM', KEYS[2], command.id)
redis.call('LPUSH', KEYS[3], cjson.encode(command))
redis.call('LTRIM', KEYS[3], 0, 199)
redis.call('EXPIRE', KEYS[3], 604800)
return cjson.encode({ok=true, command=command})
`;

export async function createCommand(email: string, deviceId: string, action: CommandAction, idempotencyKey: string, durationMs = 1500) {
  const now = Date.now();
  const command: RemoteCommand = {
    id: randomUUID(), deviceId, action, createdAt: now,
    expiresAt: now + commandFreshnessMs, status: "Pending", updatedAt: now,
    ...(action === "power_press" ? { durationMs } : {}),
  };
  const owner = createHash("sha256").update(email).digest("hex").slice(0, 24);
  const result = await redis().eval<[string, number, number], unknown>(enqueueCommandScript, [
    `rpc:idempotency:${owner}:${idempotencyKey}`,
    `rpc:rate:${owner}`,
    `rpc:command:${command.id}`,
    "rpc:commands:pending",
    "rpc:events",
    "rpc:windows:heartbeat",
    "rpc:power:press-cooldown",
    "rpc:device:heartbeat",
  ], [JSON.stringify(command), commandTtl, now]);
  const parsed = parseRedisJson<{ ok: boolean; reason?: string; command?: RemoteCommand; duplicate?: boolean }>(result);
  if (!parsed.ok) return { ok: false as const, reason: parsed.reason };
  return { ok: true as const, command: parsed.command ?? null, duplicate: parsed.duplicate ?? false };
}

export async function isDeviceOnline() {
  const raw = await redis().get<string>("rpc:device:heartbeat");
  if (!raw) return false;
  const heartbeat = (typeof raw === "string" ? JSON.parse(raw) : raw) as { lastSeen?: unknown };
  return typeof heartbeat.lastSeen === "number" && Date.now() - heartbeat.lastSeen <= 360_000;
}

export async function getCommand(id: string): Promise<RemoteCommand | null> {
  const raw = await redis().get<string>(`rpc:command:${id}`);
  if (!raw) return null;
  return (typeof raw === "string" ? JSON.parse(raw) : raw) as RemoteCommand;
}

export async function cancelCommand(id: string) {
  const result = await redis().eval<[number, number], unknown>(cancelScript, [
    `rpc:command:${id}`, "rpc:commands:pending", "rpc:events",
  ], [Date.now(), commandTtl]);
  return parseRedisJson<{ ok: boolean; reason?: string; command?: RemoteCommand }>(result);
}

export async function readDashboardState() {
  const client = redis();
  const [rawHeartbeat, rawWindows, rawEvents] = await client
    .pipeline()
    .get<string>("rpc:device:heartbeat")
    .get<string>("rpc:windows:heartbeat")
    .lrange<string>("rpc:events", 0, 199)
    .exec<[string | null, string | null, string[]]>();
  const heartbeat = rawHeartbeat
    ? (typeof rawHeartbeat === "string" ? JSON.parse(rawHeartbeat) : rawHeartbeat) as Record<string, unknown>
    : null;
  const windows = rawWindows;
  const commands = (rawEvents ?? []).map((entry) =>
    (typeof entry === "string" ? JSON.parse(entry) : entry) as RemoteCommand,
  );
  const lastSeen = typeof heartbeat?.lastSeen === "number" ? heartbeat.lastSeen : null;
  const windowsHeartbeat = windows
    ? (typeof windows === "string" ? JSON.parse(windows) : windows) as WindowsHeartbeat & Record<string, unknown>
    : null;
  const windowsFresh = typeof windowsHeartbeat?.lastSeen === "number" && Date.now() - windowsHeartbeat.lastSeen <= 90_000;
  const taskHistory = buildTaskHistory(commands, windowsHeartbeat, Date.now());
  const waitingForBoot = taskHistory.some((command) => command.action === "power_press" && command.status === "Completed" && command.confirmationDeadlineAt && Date.now() <= command.confirmationDeadlineAt && !command.events.some((event) => event.status === "Confirmación de Windows"));
  return {
    deviceOnline: lastSeen !== null && Date.now() - lastSeen <= 360_000,
    lastSeen,
    heartbeat,
    windowsOnline: windowsFresh,
    computerState: windowsFresh ? "Encendida confirmada" as const : waitingForBoot ? "Esperando arranque" as const : windowsHeartbeat?.kind === "shutdown" ? "Apagado solicitado" as const : windowsHeartbeat ? "Sin respuesta" as const : "Desconocido" as const,
    windows: windowsHeartbeat,
    commands: taskHistory,
  };
}

type HistoryEvent = { status: string; at: number; key: string; message?: string };
export type CommandHistory = RemoteCommand & { events: HistoryEvent[]; totalDurationMs: number; finalResult: string };

export function buildTaskHistory(events: RemoteCommand[], windows: WindowsHeartbeat | null, now = Date.now()): CommandHistory[] {
  const byId = new Map<string, RemoteCommand[]>();
  for (const command of events) {
    if (!command?.id || !Number.isFinite(command.updatedAt)) continue;
    const list = byId.get(command.id) ?? [];
    list.push(command);
    byId.set(command.id, list);
  }
  const output: CommandHistory[] = [];
  for (const [id, snapshots] of byId) {
    snapshots.sort((a, b) => a.updatedAt - b.updatedAt || a.status.localeCompare(b.status));
    let current = snapshots[0];
    let finalSeen = false;
    const seen = new Set<string>();
    const timeline: HistoryEvent[] = [];
    for (const snapshot of snapshots) {
      if (finalSeen) continue;
      if (["Completed", "Failed", "Expired", "Cancelled", "Unknown"].includes(snapshot.status)) finalSeen = true;
      const at = snapshot.status === "Pending" ? snapshot.createdAt : snapshot.status === "Received" ? snapshot.receivedAt ?? snapshot.updatedAt : snapshot.updatedAt;
      const key = `${snapshot.status}:${at}:${snapshot.message ?? ""}`;
      if (!seen.has(key)) { seen.add(key); timeline.push({ status: snapshot.status, at, key, message: snapshot.message }); }
      if (snapshot.updatedAt >= current.updatedAt) current = snapshot;
    }
    if (current.action === "power_press" && current.status === "Completed" && current.confirmationDeadlineAt) {
      if (windows && windows.kind === "heartbeat" && current.baselineBootId && windows.bootId !== current.baselineBootId && windows.lastSeen >= current.updatedAt) {
        const at = windows.lastSeen;
        const key = `Windows:${at}:${windows.bootId}`;
        if (!seen.has(key)) timeline.push({ status: "Confirmación de Windows", at, key });
      } else if (now <= current.confirmationDeadlineAt) {
        timeline.push({ status: "Esperando arranque", at: current.updatedAt + 1, key: `waiting:${id}` });
      } else if (!timeline.some((event) => event.status === "Confirmación de Windows")) {
        timeline.push({ status: "Sin respuesta", at: current.confirmationDeadlineAt, key: `no-response:${id}` });
      }
    }
    timeline.sort((a, b) => a.at - b.at || a.status.localeCompare(b.status) || a.key.localeCompare(b.key));
    const windowsConfirmation = timeline.find((event) => event.status === "Confirmación de Windows");
    const durationEnd = windowsConfirmation?.at ?? (current.confirmationDeadlineAt && current.status === "Completed" ? Math.min(now, current.confirmationDeadlineAt) : current.updatedAt);
    output.push({ ...current, events: timeline, totalDurationMs: Math.max(0, durationEnd - current.createdAt), finalResult: windowsConfirmation ? "Encendida confirmada con nuevo boot" : current.message || current.status });
  }
  return output.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
}

export const windowsHeartbeatScript = `
local previous = redis.call('GET', KEYS[1])
local incoming = cjson.decode(ARGV[1])
if previous then
  local old = cjson.decode(previous)
  if tonumber(incoming.authTimestamp) <= tonumber(old.authTimestamp) or incoming.authNonce == old.authNonce then return 'STALE' end
  if incoming.kind == 'heartbeat' and tonumber(incoming.authTimestamp) - tonumber(old.authTimestamp) < 25 then return 'TOO_SOON' end
  if incoming.bootId ~= old.bootId and incoming.kind == 'heartbeat' then incoming.bootStartedAt = incoming.lastSeen - incoming.uptimeSeconds * 1000
  else incoming.bootStartedAt = old.bootStartedAt end
else incoming.bootStartedAt = incoming.lastSeen - incoming.uptimeSeconds * 1000 end
redis.call('SET', KEYS[1], cjson.encode(incoming))
return 'OK'
`;

export async function storeWindowsHeartbeat(value: WindowsHeartbeat) {
  const result = await redis().eval<[string], unknown>(windowsHeartbeatScript, ["rpc:windows:heartbeat"], [JSON.stringify(value)]);
  return result;
}

export const pollScript = `
local commandKeyById = {}
for i=7,#KEYS do commandKeyById[ARGV[i-2]] = KEYS[i] end
local rate = redis.call('INCR', KEYS[6])
if rate == 1 then redis.call('EXPIRE', KEYS[6], 60) end
if rate > 3 then return 'RATE_LIMITED' end
if redis.call('SET', KEYS[1], '1', 'EX', 120, 'NX') == false then return 'REPLAY' end
local now = tonumber(ARGV[1])
local uncertain = redis.call('ZRANGEBYSCORE', KEYS[5], '-inf', now - 120000, 'LIMIT', 0, 20)
for _, uncertainId in ipairs(uncertain) do
  local uncertainKey = commandKeyById[uncertainId]
  if uncertainKey then
    local uncertainRaw = redis.call('GET', uncertainKey)
    if uncertainRaw then
    local uncertainCommand = cjson.decode(uncertainRaw)
    if uncertainCommand.status == 'Received' or uncertainCommand.status == 'Executing' then
      uncertainCommand.status = 'Unknown'
      uncertainCommand.updatedAt = now
      uncertainCommand.message = 'No se recibio confirmacion a tiempo; no se repetira.'
      redis.call('SET', uncertainKey, cjson.encode(uncertainCommand), 'EX', 604800)
      redis.call('LPUSH', KEYS[4], cjson.encode(uncertainCommand))
      redis.call('LTRIM', KEYS[4], 0, 199)
      redis.call('EXPIRE', KEYS[4], 604800)
    end
    end
    redis.call('ZREM', KEYS[5], uncertainId)
  end
end
local heartbeat = cjson.decode(ARGV[2])
heartbeat.lastSeen = now
redis.call('SET', KEYS[2], cjson.encode(heartbeat), 'EX', 420)
local recovery = heartbeat.recovery
if recovery then
  local recoveryKey = commandKeyById[recovery.id]
  if recoveryKey then
    local previous = redis.call('GET', recoveryKey)
    if previous then
    local command = cjson.decode(previous)
    if command.status == 'Received' or command.status == 'Executing' then
      command.status = 'Unknown'
      command.updatedAt = now
      command.message = 'ESP32 reinicio durante la ejecucion; no se repetira.'
      redis.call('SET', recoveryKey, cjson.encode(command), 'EX', 604800)
      redis.call('ZREM', KEYS[5], recovery.id)
      redis.call('LPUSH', KEYS[4], cjson.encode(command))
      redis.call('LTRIM', KEYS[4], 0, 199)
      redis.call('EXPIRE', KEYS[4], 604800)
    end
  end
  end
  return cjson.encode({ok=true, command=nil, recovered=true})
end
for i=1,20 do
  local ids = redis.call('ZRANGE', KEYS[3], 0, 0)
  if #ids == 0 then return cjson.encode({ok=true, command=nil}) end
  local id = ids[1]
  local key = commandKeyById[id]
  if not key then return cjson.encode({ok=true, command=nil, retry=true}) end
  local raw = redis.call('GET', key)
  if not raw then
    redis.call('ZREM', KEYS[3], id)
  else
    local command = cjson.decode(raw)
    if tonumber(command.createdAt) < tonumber(ARGV[4]) then
      command.status = 'Expired'
      command.updatedAt = now
      command.message = 'Comando anterior al corte de seguridad; requiere una confirmacion nueva.'
      redis.call('SET', key, cjson.encode(command), 'EX', 604800)
      redis.call('ZREM', KEYS[3], id)
      redis.call('LPUSH', KEYS[4], cjson.encode(command))
      redis.call('LTRIM', KEYS[4], 0, 199)
      redis.call('EXPIRE', KEYS[4], 604800)
    elseif command.deviceId ~= ARGV[3] then
      command.status = 'Failed'
      command.updatedAt = now
      command.message = 'Comando dirigido a un dispositivo distinto.'
      redis.call('SET', key, cjson.encode(command), 'EX', 604800)
      redis.call('ZREM', KEYS[3], id)
      redis.call('LPUSH', KEYS[4], cjson.encode(command))
      redis.call('LTRIM', KEYS[4], 0, 199)
      redis.call('EXPIRE', KEYS[4], 604800)
    elseif not command.connectionId or command.connectionId ~= heartbeat.connectionId then
      command.status = 'Expired'
      command.updatedAt = now
      command.message = 'La conexion del dispositivo cambio desde que se creo el comando; no se ejecutara.'
      redis.call('SET', key, cjson.encode(command), 'EX', 604800)
      redis.call('ZREM', KEYS[3], id)
      redis.call('LPUSH', KEYS[4], cjson.encode(command))
      redis.call('LTRIM', KEYS[4], 0, 199)
      redis.call('EXPIRE', KEYS[4], 604800)
    elseif tonumber(command.expiresAt) <= now then
      command.status = 'Expired'
      command.updatedAt = now
      command.message = 'El comando vencio antes de ser recibido.'
      redis.call('SET', key, cjson.encode(command), 'EX', 604800)
      redis.call('LPUSH', KEYS[4], cjson.encode(command))
      redis.call('LTRIM', KEYS[4], 0, 199)
      redis.call('EXPIRE', KEYS[4], 604800)
      redis.call('ZREM', KEYS[3], id)
    else
      command.status = 'Received'
      command.receivedAt = now
      command.updatedAt = now
      local mqtt = heartbeat.mqtt
      if mqtt and mqtt.wakeCommandId == command.id then
        local publishedAt = tonumber(mqtt.wakePublishedAt)
        local receivedAt = tonumber(mqtt.wakeReceivedAt)
        if publishedAt and receivedAt and publishedAt >= tonumber(command.createdAt) - 5000 and publishedAt <= now and receivedAt >= publishedAt and receivedAt <= now + 5000 and receivedAt - publishedAt <= 360000 then
          command.mqttPublishedAt = publishedAt
          command.mqttReceivedAt = receivedAt
          command.mqttReceiveLatencyMs = receivedAt - publishedAt
        end
      end
      redis.call('SET', key, cjson.encode(command), 'EX', 604800)
      redis.call('ZREM', KEYS[3], id)
      redis.call('ZADD', KEYS[5], now, id)
      redis.call('EXPIRE', KEYS[5], 604800)
      redis.call('LPUSH', KEYS[4], cjson.encode(command))
      redis.call('LTRIM', KEYS[4], 0, 199)
      redis.call('EXPIRE', KEYS[4], 604800)
      local more = redis.call('ZRANGE', KEYS[3], 0, 0)
      return cjson.encode({ok=true, command=command, more=(#more > 0)})
    end
  end
end
return cjson.encode({ok=true, command=nil})
`;

export const ackScript = `
if redis.call('SET', KEYS[1], '1', 'EX', 120, 'NX') == false then return 'REPLAY' end
local raw = redis.call('GET', KEYS[2])
if not raw then return cjson.encode({ok=false, reason='not_found'}) end
local command = cjson.decode(raw)
if command.deviceId ~= ARGV[4] then return cjson.encode({ok=false, reason='device_mismatch'}) end
local nextState = ARGV[1]
local allowed = (command.status == 'Received' and (nextState == 'Executing' or nextState == 'Failed' or nextState == 'Unknown' or nextState == 'Expired')) or
  (command.status == 'Executing' and (nextState == 'Completed' or nextState == 'Failed' or nextState == 'Unknown'))
if not allowed then
  if command.status == nextState then return cjson.encode({ok=true, duplicate=true, command=command}) end
  return cjson.encode({ok=false, reason='invalid_transition', command=command})
end
command.status = nextState
command.updatedAt = tonumber(ARGV[2])
if nextState == 'Executing' then
  command.executingAt = tonumber(ARGV[2])
  if command.mqttReceivedAt then command.mqttDispatchLatencyMs = tonumber(ARGV[2]) - tonumber(command.mqttReceivedAt) end
end
command.message = ARGV[3]
if command.action == 'power_press' and nextState == 'Completed' then command.confirmationDeadlineAt = tonumber(ARGV[2]) + 180000 end
redis.call('SET', KEYS[2], cjson.encode(command), 'EX', 604800)
if nextState == 'Executing' then redis.call('ZADD', KEYS[4], tonumber(ARGV[2]), command.id)
else redis.call('ZREM', KEYS[4], command.id) end
redis.call('EXPIRE', KEYS[4], 604800)
redis.call('LPUSH', KEYS[3], cjson.encode(command))
redis.call('LTRIM', KEYS[3], 0, 199)
redis.call('EXPIRE', KEYS[3], 604800)
return cjson.encode({ok=true, command=command})
`;
