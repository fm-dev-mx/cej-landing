import type { Ticket } from "@/lib/commercial/ticket";
import styles from "./QuoteTicket.module.scss";

/** The quote as the customer receives it; the image and PDF draw the same ticket. */
export default function QuoteTicket({ ticket }: { ticket: Ticket }) {
  return (
    <article className={styles.ticket} aria-label={`Cotización ${ticket.folio}`}>
      <header className={styles.header}>
        <div>
          <p className={styles.label}>{ticket.label}</p>
          <p className={styles.folio}>{ticket.folio}</p>
        </div>
        <div className={styles.meta}>
          <p>{ticket.date}</p>
          <p className={styles.validity}>{ticket.validity}</p>
        </div>
      </header>
      <dl className={styles.specs}>
        {ticket.specs.map((spec) => (
          <div key={spec.label}>
            <dt>{spec.label}</dt>
            <dd>{spec.value}</dd>
          </div>
        ))}
      </dl>
      <ul className={styles.lines}>
        {ticket.lines.map((line, i) => (
          <li key={i}>
            <span>
              {line.label}
              <small>{line.detail}</small>
            </span>
            <b>{line.amount}</b>
          </li>
        ))}
        <li className={styles.sub}>
          <span>Subtotal (sin IVA)</span>
          <span>{ticket.subtotal}</span>
        </li>
        <li className={styles.sub}>
          <span>{ticket.vatLabel}</span>
          <span>{ticket.vat}</span>
        </li>
      </ul>
      <p className={styles.total}>
        <span>{ticket.totalLabel}</span>
        <b>{ticket.total}</b>
      </p>
      <details className={styles.notes}>
        <summary>Condiciones y pendientes ({ticket.notes.length})</summary>
        <ul>
          {ticket.notes.map((note, i) => (
            <li key={i}>{note}</li>
          ))}
        </ul>
      </details>
      <footer className={styles.footer}>{ticket.issuer.join(" · ")}</footer>
    </article>
  );
}
