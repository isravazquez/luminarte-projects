import { AsyncLocalStorage } from "node:async_hooks";

export const authQueries = new AsyncLocalStorage<{ count: number }>();
