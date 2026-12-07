import { redactSecrets } from "./redact";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  child(context: Record<string, unknown>): Logger;
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

function currentLevel(): LogLevel {
  const configured = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  return configured in LEVEL_WEIGHT ? (configured as LogLevel) : "info";
}

function write(
  level: LogLevel,
  scope: string,
  context: Record<string, unknown>,
  message: string,
  fields?: Record<string, unknown>,
): void {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[currentLevel()]) {
    return;
  }

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    scope,
    message,
    ...redactSecrets(context),
    ...(fields ? redactSecrets(fields) : {}),
  };

  const line = JSON.stringify(entry);
  if (level === "error" || level === "warn") {
    process.stderr.write(line + "\n");
  } else {
    process.stdout.write(line + "\n");
  }
}

export function createLogger(
  scope: string,
  context: Record<string, unknown> = {},
): Logger {
  return {
    debug: (message, fields) => write("debug", scope, context, message, fields),
    info: (message, fields) => write("info", scope, context, message, fields),
    warn: (message, fields) => write("warn", scope, context, message, fields),
    error: (message, fields) => write("error", scope, context, message, fields),
    child: (childContext) =>
      createLogger(scope, { ...context, ...childContext }),
  };
}
