import { createApp } from "./app";
import "./db";
import { startPruneAnalyticsJob } from "./jobs/pruneAnalytics";
import { startRedisIngestJob } from "./jobs/redisIngest";

const app = createApp();
startPruneAnalyticsJob();
startRedisIngestJob();

export default {
  port: Number(process.env.PORT ?? 8080),
  hostname: process.env.HOST ?? "0.0.0.0",
  fetch: app.fetch,
};
