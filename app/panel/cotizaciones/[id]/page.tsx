import Link from "next/link";
import { loadQuoteDocument, panelSession } from "@/lib/commercial/queries";
import { documentLines } from "@/lib/commercial/quote";
import { quoteTicket } from "@/lib/commercial/ticket";
import { snapshotPending } from "@/lib/commercial/pending";
import { customerName } from "@/lib/panel/text";
import PendingData from "@/components/panel/PendingData";
import QuoteTicket from "@/components/panel/QuoteTicket";
import QuoteShare from "@/components/panel/QuoteShare";
import CommandForm from "@/components/panel/CommandForm";
import styles from "../../panel.module.scss";
export default async function QuoteDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ revision?: string }>;
}) {
  const { id } = await params;
  const { revision } = await searchParams;
  const doc = await loadQuoteDocument(id, revision);
  const s = await panelSession();
  const { data: revisions, error } = await s.db
    .from("quote_revisions")
    .select("id,revision,created_at")
    .eq("quote_id", id)
    .eq("company_id", s.company.id)
    .order("revision", { ascending: false });
  if (error) throw new Error("read_failed");
  const text = documentLines(doc).join("\n");
  const pending = snapshotPending(doc.snapshot);
  const canEdit = s.role !== "viewer";
  const ready =
    !doc.snapshot.pending_tax &&
    (!doc.snapshot.needs_approval || doc.approved) &&
    (doc.snapshot.mode !== "formal" || doc.snapshot.formal_ready);
  const canApprove =
    canEdit &&
    doc.snapshot.needs_approval &&
    !doc.approved &&
    ["owner", "admin"].includes(s.role);
  const customer = doc.customer ? customerName(doc.customer) : null;
  return (
    <div className={styles.docked}>
      <p className={styles.topline}>
        {canEdit ? (
          <Link href={`/panel/cotizar?quote=${id}`}>‹ Editar</Link>
        ) : (
          <Link href="/panel/cotizaciones">‹ Cotizaciones</Link>
        )}
      </p>
      <h1>{ready ? "Cotización lista" : "Cotización con pendientes"}</h1>
      {!ready && (
        <p className={styles.note} role="status">
          {doc.snapshot.pending_tax
            ? "Falta definir el IVA."
            : doc.snapshot.needs_approval && !doc.approved
              ? "Falta la autorización de un dueño o administrador."
              : "Faltan datos para la cotización formal."}{" "}
          Revísalo antes de enviarla.
        </p>
      )}
      <QuoteTicket ticket={quoteTicket(doc)} />
      <QuoteShare
        text={text}
        url={`/panel/cotizaciones/${id}/exportar/${doc.revisionId}`}
        name={`${doc.folio}-r${doc.revision}`}
        phone={doc.customerPhone}
        customer={customer}
      />
      {canEdit && ready && doc.customerId && (
        <details className={styles.fold}>
          <summary>Convertir en pedido</summary>
          <p>
            Se conservan los importes de esta revisión; la venta se confirma en
            el pedido.
          </p>
          <CommandForm
            kind="order"
            payload={{ revision_id: doc.revisionId }}
            fields={[
              {
                name: "address",
                label: "Dirección de entrega",
                required: true,
              },
            ]}
            label="Guardar pedido de esta revisión"
            destination="/panel/pedidos/:id"
          />
        </details>
      )}
      {canEdit && !ready && doc.customerId && (
        <p className={styles.muted}>
          Para convertirla en pedido primero hay que resolver lo pendiente o
          autorizarla.
        </p>
      )}
      {canApprove && (
        <details className={styles.fold}>
          <summary>Autorizar esta revisión</summary>
          <CommandForm
            kind="approve"
            payload={{ id: doc.revisionId }}
            fields={[
              {
                name: "reason",
                label: "Motivo de autorización",
                required: true,
              },
            ]}
            label="Autorizar revisión"
          />
        </details>
      )}
      {pending.length > 0 && (
        <details className={styles.fold}>
          <summary>Datos pendientes ({pending.length})</summary>
          <PendingData
            items={pending}
            title="Datos pendientes en esta revisión"
          />
        </details>
      )}
      {revisions && revisions.length > 1 && (
        <details className={styles.fold}>
          <summary>Revisiones ({revisions.length})</summary>
          <ul className={styles.cards}>
            {revisions.map((r) => (
              <li key={r.id}>
                <Link
                  className={styles.chip}
                  href={`?revision=${r.id}`}
                  aria-current={r.revision === doc.revision ? "page" : undefined}
                >
                  Revisión {r.revision}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
