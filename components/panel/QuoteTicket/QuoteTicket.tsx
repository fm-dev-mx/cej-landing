import Image from "next/image";
import { PRICE_NOTE, type Ticket } from "@/lib/commercial/ticket";
import styles from "./QuoteTicket.module.scss";

/** The quote as the customer receives it; the image and PDF draw the same ticket. */
export default function QuoteTicket({ ticket }: { ticket: Ticket }) {
  return (
    <article className={styles.ticket} aria-label={`Cotización ${ticket.folio}`}>
      <header className={styles.header}>
        <div className={styles.brand}>
          <Image
            src="/logo-isotype-white.png"
            alt=""
            width={72}
            height={37}
            style={{ height: "auto" }}
          />
          <p>{ticket.brand}</p>
        </div>
        <div className={styles.document}>
          <p className={styles.label}>{ticket.label}</p>
          <p>{ticket.folio}</p>
        </div>
      </header>
      <dl className={styles.facts}>
        {[...ticket.recipient, ...ticket.dates].map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd>{fact.value}</dd>
          </div>
        ))}
      </dl>
      <ul className={styles.lines}>
        {ticket.lines.map((line, i) => (
          <li key={i}>
            <span>
              <strong>{line.label}</strong>
              {line.quantity && (
                <small>
                  {line.quantity} × {line.unitPrice}
                </small>
              )}
              {line.detail && <small>{line.detail}</small>}
            </span>
            <b>{line.amount}</b>
          </li>
        ))}
      </ul>
      <dl className={styles.totals}>
        <div>
          <dt>Subtotal</dt>
          <dd>{ticket.subtotal}</dd>
        </div>
        <div>
          <dt>{ticket.vatLabel}</dt>
          <dd>{ticket.vat}</dd>
        </div>
        <div className={styles.total}>
          <dt>{ticket.totalLabel}</dt>
          <dd>{ticket.total}</dd>
        </div>
      </dl>
      <p className={styles.priceNote}>{PRICE_NOTE}</p>
      {ticket.sections.length > 0 && (
        <dl className={styles.sections}>
          {ticket.sections.map((section) => (
            <div key={section.label}>
              <dt>{section.label}</dt>
              <dd>{section.text}</dd>
            </div>
          ))}
        </dl>
      )}
      {ticket.issuer.length > 0 && (
        <footer className={styles.footer}>
          {ticket.issuer.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </footer>
      )}
    </article>
  );
}
