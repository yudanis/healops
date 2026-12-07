export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export type Awaitable<T> = T | Promise<T>;

export type Environment = "development" | "test" | "staging" | "production";

export interface Result<T, E = Error> {
  ok: boolean;
  value?: T;
  error?: E;
}
