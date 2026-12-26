import type {Role, TelemetryEvent} from "./contract";
export const roles: readonly Role[];
export const sourceIds: readonly string[];
export const seed: number;
export function fixture(initial?:number): TelemetryEvent[];
export function select(events:readonly TelemetryEvent[], source:string): readonly TelemetryEvent[];
export function mean(values:readonly number[]): number | null;
