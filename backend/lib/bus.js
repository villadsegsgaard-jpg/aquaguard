// Tiny in-process event bus so routes can publish events (new alert, new
// false-alarm) without importing server.js directly (which would create a
// circular import between server.js <-> routes/alerts.js).
import { EventEmitter } from "node:events";

export const bus = new EventEmitter();
