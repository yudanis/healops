import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { createLogger, loadConfig } from "@healops/shared";

import { AppModule } from "./app.module";

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger("api");
  const app = await NestFactory.create(AppModule, {
    logger: false,
    rawBody: true,
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle("HealOps API")
    .setDescription(
      "Self-healing maintenance engine. Receives monitoring webhooks, normalizes errors, persists investigations, and enqueues repair jobs.",
    )
    .setVersion("0.1.0")
    .addTag("health", "Service liveness")
    .addTag("webhooks", "Incoming monitoring provider webhooks")
    .addTag("investigations", "Investigation status and diagnosis")
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("docs", app, document);

  await app.listen(config.api.port);

  logger.info("HealOps API listening", {
    port: config.api.port,
    docs: `http://localhost:${config.api.port}/docs`,
  });
}

bootstrap().catch((error: unknown) => {
  createLogger("api").error("Failed to start HealOps API", {
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
