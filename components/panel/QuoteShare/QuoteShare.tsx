"use client";
import { useState } from "react";
import { MessageCircle } from "lucide-react";
import panel from "@/app/panel/panel.module.scss";
import styles from "./QuoteShare.module.scss";

interface Props {
  /** Plain text of the quote, for «Copiar texto». */
  text: string;
  /** Export route of this revision; `?format=png|pdf` picks the file. */
  url: string;
  /** File name without extension, e.g. the folio. */
  name: string;
  /** Customer phone, already international (52…). */
  phone?: string | null;
  customer?: string | null;
}

const isAbort = (e: unknown) => e instanceof Error && e.name === "AbortError";

export default function QuoteShare({ text, url, name, phone, customer }: Props) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function png() {
    const res = await fetch(`${url}?format=png`);
    if (!res.ok) throw new Error("export_failed");
    return res.blob();
  }
  function download(blob: Blob, file: string) {
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  async function copyImage(blob: Promise<Blob>) {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write)
      return false;
    try {
      // A pending Blob keeps the click's permission while the image downloads.
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      return true;
    } catch {
      return false;
    }
  }
  async function shareFile(blob: Blob) {
    const file = new File([blob], `${name}.png`, { type: "image/png" });
    if (!navigator.canShare?.({ files: [file] })) return false;
    await navigator.share({ files: [file], title: name });
    return true;
  }
  async function run(task: () => Promise<string>) {
    if (busy) return;
    setBusy(true);
    setMessage("Preparando…");
    try {
      setMessage(await task());
    } catch (e) {
      setMessage(
        isAbort(e)
          ? "Envío cancelado."
          : "No se pudo preparar la imagen. Revisa tu conexión y vuelve a intentar.",
      );
    } finally {
      setBusy(false);
    }
  }

  const chat = phone ? `https://wa.me/${phone}` : "https://wa.me/";
  const to = phone
    ? `el chat de ${customer ?? "el cliente"}`
    : "el chat del cliente (no tiene teléfono guardado)";

  const whatsapp = () =>
    run(async () => {
      const phoneLike = window.matchMedia?.("(pointer: coarse)").matches;
      if (phoneLike) {
        const blob = await png();
        if (await shareFile(blob)) return "Listo: elige WhatsApp y el chat.";
        download(blob, `${name}.png`);
        window.open(chat, "_blank", "noopener");
        return `Tu teléfono no deja compartir la imagen: la descargamos. Adjúntala en ${to}.`;
      }
      const blob = png();
      const copied = await copyImage(blob);
      if (!copied) download(await blob, `${name}.png`);
      window.open(chat, "_blank", "noopener");
      return copied
        ? `Imagen copiada. En WhatsApp abre ${to} y pega con Ctrl+V.`
        : `No se pudo copiar la imagen: la descargamos. Adjúntala en ${to}.`;
    });

  const copy = () =>
    run(async () => {
      const blob = png();
      if (await copyImage(blob)) return "Imagen copiada. Pégala en el chat.";
      download(await blob, `${name}.png`);
      return "Este navegador no deja copiar imágenes: la descargamos.";
    });

  const share = () =>
    run(async () => {
      const blob = await png();
      if (await shareFile(blob)) return "Compartida.";
      download(blob, `${name}.png`);
      return "Este navegador no deja compartir archivos: descargamos la imagen.";
    });

  const copyText = () =>
    run(async () => {
      try {
        await navigator.clipboard.writeText(text);
        return "Texto copiado.";
      } catch {
        download(new Blob([text], { type: "text/plain" }), `${name}.txt`);
        return "No se pudo copiar: descargamos el texto.";
      }
    });

  return (
    <>
      <div className={styles.actions}>
        <button
          type="button"
          className={panel.buttonSecondary}
          onClick={copy}
          disabled={busy}
        >
          Copiar imagen
        </button>
        <button
          type="button"
          className={panel.buttonSecondary}
          onClick={share}
          disabled={busy}
        >
          Compartir…
        </button>
        <a className={panel.buttonSecondary} href={`${url}?format=pdf`} download>
          PDF
        </a>
        <button
          type="button"
          className={panel.buttonSecondary}
          onClick={copyText}
          disabled={busy}
        >
          Copiar texto
        </button>
      </div>
      <p role="status" className={styles.status}>
        {message}
      </p>
      <div className={panel.dock}>
        <button
          type="button"
          className={styles.whatsapp}
          onClick={whatsapp}
          disabled={busy}
        >
          <MessageCircle aria-hidden="true" size={20} />
          Enviar por WhatsApp
          {customer ? ` a ${customer}` : ""}
        </button>
      </div>
    </>
  );
}
