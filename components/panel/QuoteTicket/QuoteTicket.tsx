import Image from "next/image";
import {
  LINES_LABEL,
  PRICE_NOTE,
  type Ticket,
} from "@/lib/commercial/ticket";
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
          <p>
            {ticket.folio} · {ticket.date}
          </p>
        </div>
      </header>
      {(ticket.customer || ticket.project) && (
        <div className={styles.recipient}>
          {ticket.customer && <p className={styles.customer}>{ticket.customer}</p>}
          {ticket.project && <p>{ticket.project}</p>}
        </div>
      )}
      <div className={styles.hero}>
        <p>{ticket.totalLabel}</p>
        <p className={styles.total}>{ticket.total}</p>
        <p className={styles.validity}>{ticket.validity}</p>
      </div>
      <p className={styles.linesHead}>
        <b>{LINES_LABEL}</b>
        <span>{PRICE_NOTE}</span>
      </p>
      <ul className={styles.lines}>
        {ticket.lines.map((line, i) => (
          <li key={i}>
            <span>
              <b>{line.label}</b>
              {line.detail && <small>{line.detail}</small>}
            </span>
            <span className={styles.amount}>{line.amount}</span>
          </li>
        ))}
      </ul>
      <dl className={styles.sums}>
        {ticket.subtotal && (
          <div>
            <dt>Subtotal</dt>
            <dd>{ticket.subtotal}</dd>
          </div>
        )}
        <div>
          <dt>{ticket.vatLabel}</dt>
          <dd>{ticket.vat}</dd>
        </div>
      </dl>
      {ticket.accept && (
        <div className={styles.accept}>
          <p>
            <b>{ticket.accept.title}</b>
          </p>
          <p>{ticket.accept.terms}</p>
        </div>
      )}
      {ticket.conditions && (
        <p className={styles.conditions}>{ticket.conditions}</p>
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
