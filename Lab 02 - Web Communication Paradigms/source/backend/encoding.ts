import type { Update } from "../contracts/telemetry.js";

export interface EncodedUpdate {
  update: Update;
  json: string;
}

export function encodeUpdate(update: Update): EncodedUpdate {
  return { update, json: JSON.stringify(update) };
}

export function encodeBatch(events: EncodedUpdate[]): string {
  return `[${events.map(({ json }) => json).join(",")}]`;
}

export function encodeSse({ update, json }: EncodedUpdate): string {
  return `id: ${update.cursor}\ndata: ${json}\n\n`;
}
