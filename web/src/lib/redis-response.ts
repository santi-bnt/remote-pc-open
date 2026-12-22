/**
 * @upstash/redis automatically JSON-deserializes EVAL replies by default.
 * Keep support for raw strings so callers also work with automaticDeserialization=false.
 */
export function parseRedisJson<T>(result: unknown): T {
  return (typeof result === "string" ? JSON.parse(result) : result) as T;
}
