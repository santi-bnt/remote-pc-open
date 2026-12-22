import { Redis } from "@upstash/redis";

let instance: Redis | undefined;

export function redis(): Redis {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error("Redis is not configured");
  instance ??= new Redis({ url, token });
  return instance;
}

export function deviceConfig() {
  const id = process.env.REMOTE_PC_DEVICE_ID;
  const secret = process.env.REMOTE_PC_DEVICE_SECRET;
  if (!id || !secret || !/^[a-f0-9]{64}$/i.test(secret)) throw new Error("Device credentials are not configured");
  return { id, secret };
}
