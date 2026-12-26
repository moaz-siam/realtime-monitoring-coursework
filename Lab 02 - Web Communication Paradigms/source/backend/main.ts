import "reflect-metadata";
import { Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { WsAdapter } from "@nestjs/platform-ws";
import { join } from "node:path";
import { TransportController } from "./transport.controller.js";
import { TelemetryService } from "./telemetry.service.js";
import { UpdateGateway } from "./update.gateway.js";

@Module({ controllers: [TransportController], providers: [TelemetryService, UpdateGateway] })
class LabModule {}

async function main() {
  const port = Number(process.env.PORT ?? 4300);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error("Invalid PORT");
  const app = await NestFactory.create<NestExpressApplication>(LabModule, { logger: ["warn", "error"] });
  app.useStaticAssets(join(import.meta.dirname, "../frontend"));
  app.useWebSocketAdapter(new WsAdapter(app));
  app.enableShutdownHooks();
  await app.listen(port, "127.0.0.1");
  console.log(`LAB2_READY ${await app.getUrl()}`);
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
