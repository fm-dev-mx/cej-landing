import { it, expect, vi } from "vitest";
import { dispatchTestOutbox } from "./outbox";

vi.mock("server-only", () => ({}));

const destination = {
  datasetId: "synthetic",
  apiVersion: "test",
  testEventCode: "TEST_SYNTHETIC",
  accessToken: "local-synthetic-placeholder",
  verified: true,
  testOnly: true as const,
};

// Minimal stand-in for the three calls the dispatcher makes.
function fakeDb(payload: unknown) {
  const updates: Record<string, unknown>[] = [];
  const receipt = {
    eq: () => receipt,
    select: async () => ({ data: [{ id: "row-1" }], error: null }),
  };
  const db = {
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: {
              enabled: true,
              verified: true,
              test_only: true,
              dataset_id: destination.datasetId,
              api_version: destination.apiVersion,
            },
            error: null,
          }),
        }),
      }),
      update: (values: Record<string, unknown>) => {
        updates.push(values);
        return receipt;
      },
    }),
    rpc: async () => ({
      data: [{ id: "row-1", attempts: 1, payload }],
      error: null,
    }),
  } as unknown as Parameters<typeof dispatchTestOutbox>[0];
  return { db, updates };
}

const secondsAgo = (seconds: number) => Math.floor(Date.now() / 1000) - seconds;

it.each([
  { event_time: secondsAgo(7 * 86400 + 60) },
  { event_time: secondsAgo(-3600) },
  {},
])(
  "returns a stored payload outside the send window to local pending: %o",
  async (payload) => {
    const { db, updates } = fakeDb(payload);
    const transport = vi.fn();
    const results = await dispatchTestOutbox(
      db,
      "company",
      destination,
      transport,
    );
    expect(transport).not.toHaveBeenCalled();
    expect(results).toEqual([{ id: "row-1", status: "pending_eligibility" }]);
    expect(updates).toEqual([
      {
        status: "pending_eligibility",
        last_error: "event_time_outside_window",
        leased_until: null,
      },
    ]);
  },
);

it("sends a stored payload that is still inside the window", async () => {
  const { db } = fakeDb({ event_time: secondsAgo(6 * 86400) });
  const transport = vi
    .fn()
    .mockResolvedValue({ httpOk: true, events_received: 1 });
  const results = await dispatchTestOutbox(
    db,
    "company",
    destination,
    transport,
  );
  expect(transport).toHaveBeenCalledOnce();
  expect(results).toEqual([{ id: "row-1", status: "accepted" }]);
});
