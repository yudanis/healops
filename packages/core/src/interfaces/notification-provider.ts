export type NotificationLevel = "info" | "warning" | "error";

export interface Notification {
  title: string;
  message: string;
  level: NotificationLevel;
  url?: string;
  metadata?: Record<string, unknown>;
}

export interface NotificationProvider {
  getName(): string;

  send(notification: Notification): Promise<void>;
}
