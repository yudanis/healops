import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { createLogger, loadConfig } from "@healops/shared";

import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger("api");
  const app = await NestFactory.create(AppModule, {
    logger: false,
    rawBody: true,
  });

  await app.listen(config.api.port);

  logger.info("HealOps API listening", { port: config.api.port });
}

bootstrap().catch((error: unknown) => {
  createLogger("api").error("Failed to start HealOps API", {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
