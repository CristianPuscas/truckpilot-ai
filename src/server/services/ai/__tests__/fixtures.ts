/**
 * Test fixtures for the AI assistant: a fake read-only data source backed by real
 * engine output (computeHos), and a scripted model client. Test-only.
 */
import type Anthropic from "@anthropic-ai/sdk";

import type { DriverRow } from "@/components/drivers/types";
import type { DriverHos, HosEvent } from "@/components/hos/types";
import type { LoadRow } from "@/components/loads/types";
import { computeHos, DEFAULT_HOS_CONFIG } from "@/domain/hos";
import type { DutyEventInput } from "@/domain/hos/types";

import type { AssistantModelClient, ModelTurnRequest } from "../client";
import type { ToolDataSource } from "../tools";

export const DRIVER_ID = "d0000000-0000-4000-8000-000000000042";
export const TZ = "America/Chicago";
/** 2026-12-22 14:00 Chicago. */
export const NOW = Date.parse("2026-12-22T20:00:00Z");
const H = 3_600_000;

const EVENTS: DutyEventInput[] = [
  { id: "e1", status: "off_duty", startedAt: NOW - 30 * H },
  { id: "e2", status: "on_duty_not_driving", startedAt: NOW - 8 * H },
  { id: "e3", status: "driving", startedAt: NOW - 7.5 * H },
  { id: "e4", status: "on_duty_not_driving", startedAt: NOW - 2 * H },
  { id: "e5", status: "driving", startedAt: NOW - 1.5 * H },
];

export function driverHos(): DriverHos {
  const result = computeHos({ events: EVENTS, now: NOW, timezone: TZ, config: DEFAULT_HOS_CONFIG });
  const events: HosEvent[] = EVENTS.map((e) => ({
    id: e.id,
    status: e.status,
    startedAt: new Date(e.startedAt).toISOString(),
    specialCategory: "none",
    adverseDriving: false,
    origin: "manual",
    locationText: "Dallas, TX",
    notes: null,
    sourceRef: null,
    createdAt: new Date(e.startedAt).toISOString(),
    correctionId: null,
    supersedesEventId: null,
  }));
  return {
    driver: {
      id: DRIVER_ID,
      fullName: "Maria Garcia",
      driverCode: "D-1042",
      timezone: TZ,
      timezoneFallback: false,
      dispatcherId: null,
      dispatcherName: "Dee Spatcher",
      employmentStatus: "active",
    },
    now: NOW,
    config: DEFAULT_HOS_CONFIG,
    homeTerminalTimezone: TZ,
    result,
    events,
    days: [],
  };
}

export function driverRow(): DriverRow {
  return {
    id: DRIVER_ID,
    driverCode: "D-1042",
    fullName: "Maria Garcia",
    phone: "555-0100",
    email: "maria@example.test",
    cdlNumber: "SECRET-CDL-123",
    cdlState: "TX",
    cdlClass: "A",
    cdlExpiresOn: "2027-06-30",
    medicalCardExpiresOn: null,
    employmentStatus: "active",
    hireDate: "2024-01-02",
    terminationDate: null,
    timezone: TZ,
    homeState: "TX",
    dispatcherId: "a0000000-0000-4000-8000-000000000002",
    dispatcherName: "Dee Spatcher",
    notes: null,
    createdAt: "2024-01-02T00:00:00Z",
    updatedAt: "2024-01-02T00:00:00Z",
    assignmentId: null,
    assignmentRole: null,
    truckId: null,
    truckUnit: "T-7",
    trailerId: null,
    trailerUnit: null,
    coDriverId: null,
    coDriverName: null,
    currentStatus: "driving",
    statusSince: new Date(NOW - 1.5 * H).toISOString(),
    activityState: "driving",
    availability: "on_load",
    activeLoadId: null,
    activeLoadNumber: "L-10023",
  } as DriverRow;
}

export function loadRow(): LoadRow {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    loadNumber: "L-10023",
    status: "assigned",
    brokerName: "Acme Logistics",
    pickupCity: "Dallas",
    pickupState: "TX",
    pickupAt: new Date(NOW + 2 * H).toISOString(),
    pickupTimezone: TZ,
    deliveryCity: "Memphis",
    deliveryState: "TN",
    deliveryAt: new Date(NOW + 20 * H).toISOString(),
    deliveryTimezone: TZ,
    rateCents: 250_000,
    miles: 452,
    ratePerMile: 5.53,
    isOverdue: false,
  } as LoadRow;
}

/** A data source whose every method is a vi-style spy-able async function. */
export function fakeDataSource(overrides: Partial<ToolDataSource> = {}): ToolDataSource & { calls: string[] } {
  const calls: string[] = [];
  const track =
    <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R>) =>
    async (...a: A) => {
      calls.push(name);
      return fn(...a);
    };
  const base: ToolDataSource = {
    searchDrivers: async () => ({ rows: [driverRow()], total: 1 }),
    getDriver: async (id) => (id === DRIVER_ID ? driverRow() : null),
    getDriverHos: async (id) => (id === DRIVER_ID ? driverHos() : null),
    listDriverLoads: async () => [],
    getLoadById: async () => loadRow(),
    findLoadByNumber: async (n) => (n === "L-10023" ? loadRow() : null),
    listLoads: async () => ({ rows: [loadRow()], total: 1, timeZone: TZ }),
    getLoadFeasibility: async () => null,
    getFleetSummary: async () => ({
      scope: "all",
      timeZone: TZ,
      stats: {
        total_drivers: 12,
        active_drivers: 11,
        available_drivers: 4,
        drivers_on_duty: 5,
        drivers_sleeper: 1,
        drivers_on_break: 0,
        hos_warnings: 2,
        hos_engine_active: true,
        active_loads: 6,
        pending_deliveries: 3,
        completed_loads_30d: 40,
        completed_since: "2026-11-22",
        open_violations: 1,
        pending_corrections: 2,
        expiring_items: 3,
        generated_at: new Date(NOW).toISOString(),
      },
    }),
    listComplianceExpirations: async () => ({ rows: [], total: 0 }),
    listOpenViolations: async () => [],
    listPendingCorrections: async () => [],
    listMissingDocuments: async () => [],
    getDocument: async () => null,
    getLatestDocumentAnalysis: async () => "unavailable",
    getCompanyTimezone: async () => TZ,
  };
  const merged = { ...base, ...overrides };
  const tracked = Object.fromEntries(
    Object.entries(merged).map(([k, fn]) => [k, track(k, fn as (...a: unknown[]) => Promise<unknown>)]),
  ) as unknown as ToolDataSource;
  return Object.assign(tracked, { calls });
}

// ---------------------------------------------------------------------------
// Scripted model client
// ---------------------------------------------------------------------------
type Block = Anthropic.Beta.BetaContentBlock;

export function message(stop: Anthropic.Beta.BetaStopReason | null, content: Block[]): Anthropic.Beta.BetaMessage {
  return {
    id: `msg_${Math.random().toString(36).slice(2)}`,
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20 },
  } as unknown as Anthropic.Beta.BetaMessage;
}

export const text = (t: string): Block => ({ type: "text", text: t, citations: null }) as unknown as Block;
export const toolUse = (name: string, input: unknown, id = `toolu_${Math.random().toString(36).slice(2)}`): Block =>
  ({ type: "tool_use", id, name, input }) as unknown as Block;

export type ScriptedClient = AssistantModelClient & { requests: ModelTurnRequest[] };

/** Returns the scripted responses in order (the last one repeats); streams text blocks as deltas. */
export function scriptedClient(
  responses: (Anthropic.Beta.BetaMessage | Error | ((req: ModelTurnRequest) => Anthropic.Beta.BetaMessage))[],
): ScriptedClient {
  const requests: ModelTurnRequest[] = [];
  let i = 0;
  return {
    model: "claude-opus-5-5",
    requests,
    async createTurn(req, handlers) {
      // Snapshot: the loop mutates its messages array after the call.
      requests.push({ ...req, messages: structuredClone(req.messages) });
      const r = responses[Math.min(i++, responses.length - 1)]!;
      if (r instanceof Error) throw r;
      const msg = typeof r === "function" ? r(req) : r;
      for (const b of msg.content) if (b.type === "text") handlers?.onTextDelta?.(b.text);
      return structuredClone(msg);
    },
  };
}
