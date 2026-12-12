import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import QuoteShare from "./QuoteShare";

const props = {
  text: "Folio C-TEST Total $4,500.00",
  url: "/panel/cotizaciones/q1/exportar/r1",
  name: "C-TEST-r1",
  phone: "526561112233",
  customer: "Constructora Álamo",
};

let coarse = false;
const open = vi.fn();
const write = vi.fn();
const writeText = vi.fn();
const share = vi.fn();
const canShare = vi.fn();
const click = vi.fn();

beforeEach(() => {
  coarse = false;
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      blob: () => Promise.resolve(new Blob(["png"], { type: "image/png" })),
    }),
  );
  vi.stubGlobal(
    "ClipboardItem",
    class {
      constructor(public items: Record<string, unknown>) {}
    },
  );
  vi.stubGlobal("open", open);
  window.matchMedia = vi.fn().mockImplementation(() => ({ matches: coarse }));
  Object.defineProperty(navigator, "clipboard", {
    value: { write, writeText },
    configurable: true,
  });
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
  Object.defineProperty(navigator, "canShare", {
    value: canShare,
    configurable: true,
  });
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(click);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  [open, write, writeText, share, canShare, click].forEach((f) => f.mockReset());
});

const status = () => screen.getByRole("status");

describe("QuoteShare", () => {
  it("on a PC copies the image and opens the customer's WhatsApp chat", async () => {
    write.mockResolvedValue(undefined);
    render(<QuoteShare {...props} />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Enviar por WhatsApp a Constructora Álamo",
      }),
    );
    await waitFor(() => expect(status()).toHaveTextContent(/Imagen copiada/));
    expect(write).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(
      "https://wa.me/526561112233",
      "_blank",
      "noopener",
    );
    expect(fetch).toHaveBeenCalledWith(`${props.url}?format=png`);
  });

  it("on a PC that cannot copy images downloads the PNG and says so", async () => {
    write.mockRejectedValue(new Error("denied"));
    render(<QuoteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Enviar por WhatsApp/ }));
    await waitFor(() => expect(status()).toHaveTextContent(/la descargamos/));
    expect(click).toHaveBeenCalled();
    expect(open).toHaveBeenCalled();
  });

  it("on a phone shares the PNG file with the share sheet", async () => {
    coarse = true;
    canShare.mockReturnValue(true);
    share.mockResolvedValue(undefined);
    render(<QuoteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Enviar por WhatsApp/ }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    const file = share.mock.calls[0][0].files[0] as File;
    expect(file.name).toBe("C-TEST-r1.png");
    expect(file.type).toBe("image/png");
    expect(open).not.toHaveBeenCalled();
  });

  it("reports a cancelled share without an error", async () => {
    coarse = true;
    canShare.mockReturnValue(true);
    share.mockRejectedValue(Object.assign(new Error("x"), { name: "AbortError" }));
    render(<QuoteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: /Enviar por WhatsApp/ }));
    await waitFor(() => expect(status()).toHaveTextContent("Envío cancelado."));
  });

  it("without a phone opens WhatsApp without a number and says it", async () => {
    write.mockResolvedValue(undefined);
    render(<QuoteShare {...props} phone={null} customer={null} />);
    fireEvent.click(
      screen.getByRole("button", { name: "Enviar por WhatsApp" }),
    );
    await waitFor(() =>
      expect(status()).toHaveTextContent(/no tiene teléfono guardado/),
    );
    expect(open).toHaveBeenCalledWith("https://wa.me/", "_blank", "noopener");
  });

  it("falls back to a download when files cannot be shared", async () => {
    canShare.mockReturnValue(false);
    render(<QuoteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Compartir…" }));
    await waitFor(() =>
      expect(status()).toHaveTextContent(/descargamos la imagen/),
    );
    expect(click).toHaveBeenCalled();
  });

  it("copies the text and links the PDF", async () => {
    writeText.mockResolvedValue(undefined);
    render(<QuoteShare {...props} />);
    expect(screen.getByRole("link", { name: "PDF" })).toHaveAttribute(
      "href",
      `${props.url}?format=pdf`,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copiar texto" }));
    await waitFor(() => expect(status()).toHaveTextContent("Texto copiado."));
    expect(writeText).toHaveBeenCalledWith(props.text);
  });

  it("says when the image cannot be prepared", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    render(<QuoteShare {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Compartir…" }));
    await waitFor(() =>
      expect(status()).toHaveTextContent(/No se pudo preparar la imagen/),
    );
  });
});
