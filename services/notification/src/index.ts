import { createService } from '@a-health/http';
import { env } from './config/env.js';
import { buildPushRouter } from './routes/push.routes.js';
import { startDispatchWorker } from './workers/dispatch.worker.js';

// Producers enqueue by writing a NotificationLog row; this process drains it.
// The only routes are for devices to register for push. /health is what tells
// you the queue is being worked at all.
const service = createService({
  name: 'notification',
  port: env.PORT,
  routers: [buildPushRouter()],
  development: env.NODE_ENV === 'development',
});

startDispatchWorker();
service.start();
