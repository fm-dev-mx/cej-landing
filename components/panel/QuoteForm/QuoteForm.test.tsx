import {
  render,
  screen,
  fireEvent,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import QuoteForm from "./QuoteForm";

const submit = vi.hoisted(() => vi.fn());
const preview = vi.hoisted(() => vi.fn());
const lookup = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());

vi.mock("@/app/panel/actions", () => ({
  submitCommand: submit,
  previewQuote: preview,
  lookupQuoteChoices: lookup,
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
}));

const norte = {
  id: "c1",
  display_name: "Constructora Norte",
  primary_phone_norm: "526561112233",
};
const obras = [
  { id: "p1", customer_id: "c1", name: "Torre", address: "Av. Uno 100" },
  { id: "p2", customer_id: "c1", name: "Bodega", address: "Calle Dos 22" },
];

beforeEach(() => {
  submit.mockReset();
  push.mockReset();
  preview.mockResolvedValue({
    ok: true,
    subtotal: 25000,
    vat: 2000,
    total: 27000,
    pending_tax: false,
  });
});

const pressed = (name: string) =>
  screen.getByRole("button", { name }).getAttribute("aria-pressed");

describe("QuoteForm · Nuevo", () => {
  it("starts on Cotización and saves a generic quote without a customer", async () => {
    submit.mockResolvedValue({ ok: true, id: "q1", message: "ok" });
    render(<QuoteForm customers={[]} projects={[]} />);
    expect(pressed("Cotización")).toBe("true");
    expect(pressed("Pedido")).toBe("false");
    expect(screen.getByRole("combobox", { name: "Cliente" })).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Volumen solicitado (m³)"), {
      target: { value: "14" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ver cotización" }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0]).toMatchObject({
      kind: "quote",
      input: { volume: 14, mode: "generic" },
    });
    expect(submit.mock.calls[0][0]).not.toHaveProperty("customer_id");
    expect(push).toHaveBeenCalledWith("/panel/cotizaciones/q1");
  });

  it("turns formal when a customer is chosen and sends the chosen obra", async () => {
    submit.mockResolvedValue({ ok: false, message: "sin persistencia" });
    render(
      <QuoteForm customers={[norte]} projects={obras} customerId="c1" />,
    );
    expect(screen.getByText(/cotización formal/)).toBeInTheDocument();
    const obra = screen.getByRole("group", { name: "Obra" });
    fireEvent.click(within(obra).getByRole("button", { name: "Bodega" }));
    expect(pressed("Bodega")).toBe("true");
    fireEvent.change(screen.getByLabelText("Volumen solicitado (m³)"), {
      target: { value: "6" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ver cotización" }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0]).toMatchObject({
      kind: "quote",
      customer_id: "c1",
      project_id: "p2",
      input: { mode: "formal", volume: 6 },
    });
  });

  it("keeps a revised generic quote generic when its customer is unchanged", async () => {
    submit.mockResolvedValue({ ok: false, message: "sin persistencia" });
    render(
      <QuoteForm
        customers={[norte]}
        projects={obras}
        customerId="c1"
        quoteId="q9"
        version={2}
        initial={{ mode: "generic", volume: 5 } as never}
      />,
    );
    expect(screen.queryByText(/cotización formal/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar revisión" }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0]).toMatchObject({
      input: { mode: "generic" },
    });
  });

  it("uses chips for concrete and service and keeps the strength valid", async () => {
    submit.mockResolvedValue({ ok: false, message: "x" });
    render(<QuoteForm customers={[]} projects={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "f’c 250 kg/cm²" }));
    fireEvent.click(screen.getByRole("button", { name: "Bombeado" }));
    expect(pressed("Bombeado")).toBe("true");
    fireEvent.change(screen.getByLabelText("Volumen solicitado (m³)"), {
      target: { value: "8" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ver cotización" }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0].input).toMatchObject({
      strength: "250",
      type: "pumped",
    });
  });

  it("sends the optional return charge and shows it apart from the total", async () => {
    submit.mockResolvedValue({ ok: false, message: "x" });
    render(<QuoteForm customers={[]} projects={[]} />);
    const field = screen.getByLabelText(/Cargo por regreso del camión/);
    expect(field).toHaveValue(null);
    fireEvent.change(screen.getByLabelText("Volumen solicitado (m³)"), {
      target: { value: "8" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ver cotización" }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][0].input.returnCharge).toBeUndefined();
    fireEvent.change(field, { target: { value: "1500" } });
    expect(
      await screen.findByText(/\$1,500\.00 por camión \(no incluido/),
    ).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole("button", { name: "Ver cotización" }),
    );
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1][0].input.returnCharge).toBe(1500);
  });

  it("keeps the return charge when revising a quote", async () => {
    submit.mockResolvedValue({ ok: false, message: "x" });
    render(
      <QuoteForm
        customers={[]}
        projects={[]}
        quoteId="q9"
        version={2}
        initial={{ mode: "generic", volume: 5, returnCharge: 900 } as never}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Guardar revisión" }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0].input.returnCharge).toBe(900);
  });

  it("hides the return charge in a direct order and does not send it", async () => {
    submit.mockResolvedValue({ ok: false, message: "x" });
    render(<QuoteForm customers={[norte]} projects={obras} customerId="c1" />);
    fireEvent.change(screen.getByLabelText(/Cargo por regreso del camión/), {
      target: { value: "1500" },
    });
    fireEvent.change(screen.getByLabelText("Volumen solicitado (m³)"), {
      target: { value: "6" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Pedido" }));
    expect(
      screen.queryByLabelText(/Cargo por regreso del camión/),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guardar pedido" }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0].kind).toBe("order");
    expect(submit.mock.calls[0][0].input.returnCharge).toBeUndefined();
  });

  it("calculates the volume from measures", () => {
    render(<QuoteForm customers={[]} projects={[]} />);
    fireEvent.change(screen.getByLabelText("Largo (m)"), {
      target: { value: "10" },
    });
    fireEvent.change(screen.getByLabelText("Ancho (m)"), {
      target: { value: "5" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Usar estas medidas" }));
    const volume = screen.getByLabelText(
      "Volumen solicitado (m³)",
    ) as HTMLInputElement;
    expect(Number(volume.value)).toBeGreaterThan(4);
    expect(Number(volume.value)).toBeLessThanOrEqual(5);
  });

  it("shows the live preview and the docked m³ and total", async () => {
    render(<QuoteForm customers={[]} projects={[]} />);
    expect(
      screen.getByText(/Total provisional: falta indicar el volumen/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Falta el volumen", { exact: false }))
      .toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Volumen solicitado (m³)"), {
      target: { value: "14" },
    });
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await waitFor(() => {
      expect(screen.getByText(/Subtotal:/)).toBeInTheDocument();
      expect(screen.getByText(/^Total:/)).toBeInTheDocument();
      expect(screen.getByText("14 m³")).toBeInTheDocument();
    });
  });

  it("searches a customer with Enter and picks the only result and its first obra", async () => {
    lookup.mockResolvedValue({
      customers: [norte],
      projects: [obras[0]],
      customerCount: 1,
      projectCount: 1,
    });
    render(<QuoteForm customers={[]} projects={[]} />);
    const search = screen.getByLabelText("Buscar cliente por nombre o teléfono");
    fireEvent.change(search, { target: { value: "Norte" } });
    fireEvent.keyDown(search, { key: "Enter", code: "Enter" });
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Cliente" })).toHaveValue(
        "c1",
      ),
    );
    await waitFor(() => expect(pressed("Torre")).toBe("true"));
  });

  it("shows the refine note only when there are more customers than shown", () => {
    const one = [{ id: "c1", display_name: "Cliente 1", primary_phone_norm: null }];
    const { rerender } = render(
      <QuoteForm customers={one} projects={[]} customerCount={1} />,
    );
    expect(screen.queryByText(/Refina la búsqueda/)).not.toBeInTheDocument();
    rerender(<QuoteForm customers={one} projects={[]} customerCount={5} />);
    expect(screen.getByText(/Clientes: 1 de 5\./)).toBeInTheDocument();
  });

  it("shows Samalayuca fields only for that zone", () => {
    render(<QuoteForm customers={[]} projects={[]} />);
    expect(
      screen.queryByLabelText(/Capacidad de referencia/i),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Zona"), {
      target: { value: "samalayuca" },
    });
    expect(screen.getByLabelText(/Capacidad de referencia/i)).toBeInTheDocument();
    expect(
      screen.getByLabelText(/Tarifa de flete Samalayuca/i),
    ).toBeInTheDocument();
  });

  it("marks and focuses a server field error and keeps the capture", async () => {
    submit.mockResolvedValue({
      ok: false,
      message: "Este descuento necesita autorización de un administrador.",
      fields: {
        "input.discount":
          "Este descuento necesita autorización de un administrador.",
      },
    });
    render(<QuoteForm customers={[]} projects={[]} />);
    const volume = screen.getByLabelText("Volumen solicitado (m³)");
    fireEvent.change(volume, { target: { value: "14" } });
    const discount = screen.getByLabelText("Descuento en concreto y fibra (MXN)");
    fireEvent.change(discount, { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Ver cotización" }));
    await waitFor(() => {
      expect(discount).toHaveAttribute("aria-invalid", "true");
      expect(discount).toHaveFocus();
    });
    expect(volume).toHaveValue(14);
    expect(discount).toHaveValue(500);
  });

  it("asks for the customer before saving a pedido", async () => {
    render(<QuoteForm customers={[norte]} projects={obras} startAsOrder />);
    expect(pressed("Pedido")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Guardar pedido" }));
    const cliente = screen.getByRole("combobox", { name: /Cliente/ });
    await waitFor(() => expect(cliente).toHaveFocus());
    expect(cliente).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByText("Elige el cliente del pedido.")).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it("fills the delivery address from the obra without overwriting a typed one", () => {
    render(
      <QuoteForm customers={[norte]} projects={obras} customerId="c1" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pedido" }));
    const address = screen.getByLabelText("Dirección de entrega");
    expect(address).toHaveValue("Av. Uno 100");
    fireEvent.click(screen.getByRole("button", { name: "Bodega" }));
    expect(address).toHaveValue("Calle Dos 22");
    fireEvent.change(address, { target: { value: "Entrada lateral" } });
    fireEvent.click(screen.getByRole("button", { name: "Torre" }));
    expect(address).toHaveValue("Entrada lateral");
  });

  it("saves a pedido with the customer, obra and address", async () => {
    submit.mockResolvedValue({ ok: true, id: "o1", message: "ok" });
    render(
      <QuoteForm
        customers={[norte]}
        projects={obras}
        customerId="c1"
        startAsOrder
      />,
    );
    fireEvent.change(screen.getByLabelText("Volumen solicitado (m³)"), {
      target: { value: "9" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Guardar pedido" }));
    await waitFor(() => expect(submit).toHaveBeenCalled());
    expect(submit.mock.calls[0][0]).toMatchObject({
      kind: "order",
      customer_id: "c1",
      address: "Av. Uno 100",
      input: { volume: 9 },
    });
    expect(push).toHaveBeenCalledWith("/panel/pedidos/o1");
  });
});
