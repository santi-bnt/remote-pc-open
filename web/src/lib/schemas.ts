import { z } from "zod";

export const commandActionSchema = z.enum(["power_press", "wol"]);
export const commandStatusSchema = z.enum(["Pending", "Received", "Executing", "Completed", "Failed", "Expired", "Cancelled", "Unknown"]);
export const createCommandSchema = z.object({
  action: commandActionSchema,
  idempotencyKey: z.string().uuid(),
  durationMs: z.number().int().min(500).max(3000).optional(),
}).strict();

export const windowsHeartbeatSchema = z.object({
  kind: z.enum(["heartbeat", "shutdown"]),
  agentVersion: z.string().min(1).max(32),
  bootId: z.string().regex(/^[a-f0-9]{16,64}$/i),
  uptimeSeconds: z.number().int().nonnegative().max(31_536_000),
  batteryPercent: z.number().int().min(0).max(100).nullable(),
  onAcPower: z.boolean().nullable(),
}).strict();

export const deviceIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{8,48}$/);
export const deviceHeartbeatSchema = z.object({
  firmware: z.string().max(32),
  connectionId: z.string().regex(/^[a-f0-9]{32}$/i),
  uptimeSeconds: z.number().int().nonnegative().max(31_536_000),
  rssi: z.number().int().min(-120).max(0),
  ip: z.string().max(45),
  resetReason: z.string().max(32),
  mqtt: z.object({
    connected: z.boolean(),
    reconnectDelayMs: z.number().int().min(0).max(300000).optional(),
    wakeCommandId: z.string().uuid().optional(),
    wakePublishedAt: z.number().int().positive().optional(),
    wakeReceivedAt: z.number().int().positive().optional(),
  }).strict().optional(),
  recovery: z.object({ id: z.string().uuid(), state: z.literal("Unknown") }).optional(),
}).strict();

export const deviceAckSchema = z.object({
  state: z.enum(["Executing", "Completed", "Failed", "Expired", "Unknown"]),
  message: z.string().max(160).optional(),
}).strict();

export type CommandAction = z.infer<typeof commandActionSchema>;
export type CommandStatus = z.infer<typeof commandStatusSchema>;
export type RemoteCommand = {
  id: string;
  deviceId: string;
  action: CommandAction;
  createdAt: number;
  expiresAt: number;
  status: CommandStatus;
  receivedAt?: number;
  updatedAt: number;
  connectionId?: string | null;
  message?: string;
  durationMs?: number;
  baselineBootId?: string | null;
  confirmationDeadlineAt?: number;
  mqttPublishedAt?: number;
  mqttReceivedAt?: number;
  mqttReceiveLatencyMs?: number;
  mqttDispatchLatencyMs?: number;
  executingAt?: number;
};

export type WindowsHeartbeat = z.infer<typeof windowsHeartbeatSchema> & {
  lastSeen: number;
  authTimestamp: number;
  authNonce: string;
};
