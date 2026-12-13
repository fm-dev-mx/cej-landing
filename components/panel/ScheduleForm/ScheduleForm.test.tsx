import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ScheduleForm from "./ScheduleForm";

const submit = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
vi.mock("@/app/panel/actions", () => ({ submitCommand: submit }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
}));

const now = new Date(2026, 11, 14, 8, 0);
const save = () =>
  fireEvent.click(screen.getByRole("button", { name: "Guardar" }));

beforeEach(() => {
  submit.mockReset();
  push.mockReset();
});

describe("ScheduleForm", () => {
  it("schedules a first delivery with 1 h by default and no reason needed", async () => {
    submit.mockResolvedValue({ ok: true, message: "ok" });
    render(<ScheduleForm id="o1" version={3} now={now} />);
    fireEvent.click(screen.getByRole("button", { name: "Mañana" }));
    fireEvent.change(screen.getByLabelText("Hora"), {
      target: { value: "10:00" },
    });
    expect(screen.getByLabelText("Termina")).toHaveTextContent("11:00");
    save();
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/panel/pedidos/o1?saved=schedule"),
    );
    const sent = submit.mock.calls[0][0];
    expect(sent).toMatchObject({
      kind: "schedule",
      id: "o1",
      expected_version: 3,
      reason: "",
    });
    expect(new Date(sent.start)).toEqual(new Date(2026, 11, 15, 10, 0));
    expect(new Date(sent.end)).toEqual(new Date(2026, 11, 15, 11, 0));
  });

  it("asks for the reason when rescheduling and focuses the reason chips", async () => {
    render(
      <ScheduleForm
        id="o1"
        version={1}
        now={now}
        currentStart={new Date(2026, 11, 15, 9, 0).toISOString()}
        currentEnd={new Date(2026, 11, 15, 11, 0).toISOString()}
      />,
    );
    // The current 2 h window is kept.
    expect(screen.getByLabelText("Dura")).toHaveValue("120");
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Elige el motivo del cambio.",
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Cliente lo pidió" }),
      ).toHaveFocus(),
    );
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Otro" }));
    save();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Escribe el motivo del cambio.",
    );
    const box = screen.getByRole("textbox", { name: "Escribe el motivo" });
    await waitFor(() => expect(box).toHaveFocus());
    expect(box).toHaveAccessibleDescription("Escribe el motivo del cambio.");
  });

  it("shows clashing orders and sends the confirmation on the next save", async () => {
    submit.mockResolvedValueOnce({
      ok: false,
      message: "Choca con otro pedido.",
      conflicts: [
        {
          id: "o2",
          folio: "P-2",
          start: "2026-12-15T17:00:00Z",
          end: "2026-12-15T18:00:00Z",
        },
      ],
    });
    submit.mockResolvedValueOnce({ ok: true, message: "ok" });
    render(<ScheduleForm id="o1" version={1} now={now} />);
    save();
    expect(await screen.findByRole("link", { name: "P-2" })).toHaveAttribute(
      "href",
      "/panel/pedidos/o2",
    );
    fireEvent.click(
      screen.getByLabelText(
        "Revisé los pedidos coincidentes y confirmo el cruce",
      ),
    );
    save();
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1][0].acknowledge_conflicts).toBe(true);
  });

  it("drops the clash confirmation when the window changes", async () => {
    submit.mockResolvedValueOnce({
      ok: false,
      message: "Choca.",
      conflicts: [
        {
          id: "o2",
          folio: "P-2",
          start: "2026-12-15T17:00:00Z",
          end: "2026-12-15T18:00:00Z",
        },
      ],
    });
    render(<ScheduleForm id="o1" version={1} now={now} />);
    save();
    await screen.findByRole("link", { name: "P-2" });
    fireEvent.change(screen.getByLabelText("Hora"), {
      target: { value: "12:00" },
    });
    expect(screen.queryByRole("link", { name: "P-2" })).not.toBeInTheDocument();
  });
});
