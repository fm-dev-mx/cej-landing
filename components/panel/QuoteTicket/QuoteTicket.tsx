import Image from "next/image";
import { WhatsAppIcon } from "@/components/ui/Icon/WhatsAppIcon";
import type { Ticket } from "@/lib/commercial/ticket";
import styles from "./QuoteTicket.module.scss";

/** The quote as the customer receives it; the image and PDF draw the same ticket. */
export default function QuoteTicket({ ticket }: { ticket: Ticket }) {
  const priced = ticket.lines.some((line) => line.amount);
  return (
    <article className={styles.ticket} aria-label={`Cotización ${ticket.folio}`}>
      <header className={styles.header}>
        <Image
          src="/logo-isotype.png"
          alt={ticket.brand}
          width={98}
          height={46}
          style={{ height: "auto" }}
        />
        <div className={styles.document}>
          <p className={styles.label}>{ticket.label}</p>
          <p>
            {ticket.folio} · {ticket.date}
          </p>
        </div>
      </header>
      {(ticket.customer || ticket.project) && (
        <dl className={styles.recipient}>
          {ticket.customer && (
            <div>
              <dt>Cliente</dt>
              <dd>{ticket.customer}</dd>
            </div>
          )}
          {ticket.project && (
            <div>
              <dt>Obra</dt>
              <dd>{ticket.project}</dd>
            </div>
          )}
        </dl>
      )}
      <div className={styles.concepts}>
        <p className={styles.columns}>
          <span>Concepto</span>
          {priced && <span>Importe</span>}
        </p>
        <ul>
          {ticket.lines.map((line, i) => (
            <li key={i}>
              <span>
                <b>{line.label}</b>
                {line.details.map((detail) => (
                  <small key={detail}>{detail}</small>
                ))}
              </span>
              {line.amount && (
                <span className={styles.amount}>{line.amount}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.band}>
        <p className={styles.total}>
          <span>{ticket.totalLabel}</span> <b>{ticket.total}</b>
        </p>
        <p className={styles.notes}>
          <span>{ticket.validity}</span> <span>{ticket.taxNote}</span>
        </p>
      </div>
      {(ticket.conditions || ticket.contact) && (
        <dl className={styles.next}>
          {ticket.conditions && (
            <div>
              <dt>{ticket.conditions.label}</dt>
              <dd>{ticket.conditions.value}</dd>
            </div>
          )}
          {ticket.contact && (
            <div>
              <dt>{ticket.contact.label}</dt>
              <dd className={styles.phone}>
                {ticket.contact.whatsapp && <WhatsAppIcon size={18} />}
                {ticket.contact.value}
              </dd>
            </div>
          )}
        </dl>
      )}
      {(ticket.terms || ticket.issuer) && (
        <footer className={styles.footer}>
          {ticket.terms && <p>{ticket.terms}</p>}
          {ticket.issuer && <p>{ticket.issuer}</p>}
        </footer>
      )}
    </article>
  );
}
