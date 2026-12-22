import Image from "next/image";
import type { Ticket } from "@/lib/commercial/ticket";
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
      <ul className={styles.lines}>
        {ticket.lines.map((line, i) => (
          <li key={i}>
            <span>
              <b>{line.label}</b>
              {line.detail && <small>{line.detail}</small>}
            </span>
            {line.amount && (
              <span className={styles.amount}>{line.amount}</span>
            )}
          </li>
        ))}
      </ul>
      {(ticket.accept || ticket.conditions) && (
        <div className={styles.next}>
          {ticket.accept && (
            <>
              <p className={styles.accept}>{ticket.accept.title}</p>
              <p>{ticket.accept.terms}</p>
            </>
          )}
          {ticket.conditions && <p>{ticket.conditions}</p>}
        </div>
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
