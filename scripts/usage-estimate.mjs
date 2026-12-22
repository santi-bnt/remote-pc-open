const secondsPerMonth = 30 * 24 * 60 * 60;
const devicePollSeconds = Number(process.argv[2] ?? 180);
const visibleDashboardSeconds = Number(process.argv[3] ?? 120);
const windowsHeartbeatSeconds = Number(process.argv[4] ?? 30);
const remoteCommandCount = Number(process.argv[5] ?? 0);
if ([devicePollSeconds, visibleDashboardSeconds, windowsHeartbeatSeconds].some((value) => !Number.isFinite(value) || value < 5) || !Number.isInteger(remoteCommandCount) || remoteCommandCount < 0) {
  throw new Error("Provide polling intervals of at least 5 seconds and a non-negative integer command count.");
}
const requests = (seconds) => Math.ceil(secondsPerMonth / seconds);
const devicePolls = requests(devicePollSeconds);
const dashboardRequests = requests(visibleDashboardSeconds);
const windowsHeartbeats = requests(windowsHeartbeatSeconds);
const redisCommandsPerIdleDevicePoll = 9; // Two prefetch ZRANGEs + EVAL + six calls inside idle Lua.
const redisCommandsPerDashboardStatus = 3; // ESP heartbeat GET + Windows heartbeat GET + event LRANGE.
const redisCommandsPerWindowsHeartbeat = 3; // EVAL + replay/rate-check GET + heartbeat SET inside atomic Lua.
const upstashRedisCommands = devicePolls * redisCommandsPerIdleDevicePoll + dashboardRequests * redisCommandsPerDashboardStatus + windowsHeartbeats * redisCommandsPerWindowsHeartbeat;
const vercelInvocationUpperBound = devicePolls + dashboardRequests + windowsHeartbeats;
const redisExistingPerRemoteCommandApprox = 46;
const redisExtraWakePollPerCommandUpperBound = 9;
const upstashCommandsIncludingRemoteCommands = upstashRedisCommands + remoteCommandCount * (redisExistingPerRemoteCommandApprox + redisExtraWakePollPerCommandUpperBound);
const vercelInvocationsIncludingRemoteCommands = vercelInvocationUpperBound + remoteCommandCount;
const mqttPublisherSessionMinutesUpperBound = remoteCommandCount; // EMQX rounds each short-lived publisher session up to one minute.
const vercelMqttExtraProvisionedGbHoursUpperBound = remoteCommandCount * 2 * 7 / 3600; // 2 GB Hobby max × 7 s connect/publish cap.
console.log(JSON.stringify({
  period: "30-day conservative upper bound; one ESP32, Windows service and visible browser tab active 24 hours/day",
  devicePollSeconds, visibleDashboardSeconds, windowsHeartbeatSeconds,
  devicePollRequests: devicePolls, dashboardStatusRequests: dashboardRequests, windowsHeartbeatRequests: windowsHeartbeats,
  vercelFunctionInvocationsBeforeCommands: vercelInvocationUpperBound,
  vercelFunctionInvocationsIncludingRemoteCommands: vercelInvocationsIncludingRemoteCommands,
  upstashRedisCommandsBeforeManualActions: upstashRedisCommands,
  remoteCommandCount,
  estimatedUpstashRedisCommandsIncludingCommandsAndExtraWakePolls: upstashCommandsIncludingRemoteCommands,
  upstashFreeMonthlyCommandLimit: 500000,
  estimatedCommandHeadroomIncludingCommands: Math.max(0, 500000 - upstashCommandsIncludingRemoteCommands),
  redisCommandsPerIdleDevicePoll, redisCommandsPerDashboardStatus, redisCommandsPerWindowsHeartbeat,
  additionalRedisCommandsPerRemoteCommandApprox: redisExistingPerRemoteCommandApprox,
  possibleExtraRedisCommandsPerMqttWakePoll: redisExtraWakePollPerCommandUpperBound,
  emqxDeviceSessionMinutesAlwaysConnected: 43200,
  emqxPublisherSessionMinutesUpperBound: mqttPublisherSessionMinutesUpperBound,
  emqxSessionMinutesIncludingCommandsUpperBound: 43200 + mqttPublisherSessionMinutesUpperBound,
  emqxFreeTrafficBytes: 1073741824,
  emqxFreeRuleActions: 1000000,
  vercelMqttExtraProvisionedGbHoursUpperBound: Number(vercelMqttExtraProvisionedGbHoursUpperBound.toFixed(4)),
  caveat: "Approximation counts EVAL and each redis.call inside Lua. Excludes command acknowledgements, OAuth, retries, and browser activity beyond this single tab; observe actual Upstash counters and never enable automatic billing.",
}, null, 2));
