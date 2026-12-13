"use client";
import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  submitCommand,
  type ActionResult,
  type ScheduleConflict,
} from "@/app/panel/actions";
import {
  DURATIONS,
  REASONS,
  addDays,
  chipDay,
  initialDuration,
  localDate,
  localTime,
  windowEnd,
  windowStart,
} from "@/lib/panel/schedule";
import { PANEL_TZ } from "@/lib/panel/time";
import panel from "@/app/panel/panel.module.scss";
import styles from "./ScheduleForm.module.scss";

interface Props {
  id: string;
  version: number;
  currentStart?: string | null;
  currentEnd?: string | null;
  /** Fixed "today" for tests; defaults to the device clock. */
  now?: Date;
}
const juarez = (iso: string) =>
  new Date(iso).toLocaleString("es-MX", {
    timeZone: PANEL_TZ,
    dateStyle: "short",
    timeStyle: "short",
  });

/** Reschedule in one screen: day chips, hour, duration, computed end and a reason. */
export default function ScheduleForm({
  id,
  version,
  currentStart,
  currentEnd,
  now,
}: Props) {
  const router = useRouter();
  const uid = useId();
  const reasonRequired = Boolean(currentStart);
  const [today] = useState(() => localDate(now ?? new Date()));
  const initial = currentStart ? new Date(currentStart) : null;
  const [day, setDay] = useState(initial ? localDate(initial) : today);
  const [time, setTime] = useState(initial ? localTime(initial) : "09:00");
  const [minutes, setMinutes] = useState(
    initialDuration(currentStart, currentEnd),
  );
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [conflicts, setConflicts] = useState<ScheduleConflict[]>([]);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const quickDays = [0, 1, 2, 3, 4].map((n) => addDays(today, n));
  const [otherDay, setOtherDay] = useState(!quickDays.includes(day));
  const start = windowStart(day, time);
  const end = start ? windowEnd(start, minutes) : null;
  const reasonText = reason === "Otro" ? other.trim() : reason;

  // A different window makes the listed conflicts stale: drop them and the confirmation.
  const changeWindow = () => {
    setConflicts([]);
    setAcknowledged(false);
  };
  const pickDay = (value: string) => {
    setDay(value);
    changeWindow();
  };
  useEffect(() => {
    const first = Object.keys(errors)[0];
    if (first)
      formRef.current
        ?.querySelector<HTMLElement>(`[data-field="${first}"]`)
        ?.focus();
  }, [errors]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const found: Record<string, string> = {};
    if (!start) found.time = "Indica el día y la hora de inicio.";
    if (reasonRequired && !reason) found.reason = "Elige el motivo del cambio.";
    else if (reason === "Otro" && !other.trim())
      found.reason = "Escribe el motivo del cambio.";
    setErrors(found);
    if (Object.keys(found).length || !start || !end) return;
    locked.current = true;
    setPending(true);
    setResult(null);
    try {
      const response = await submitCommand({
        kind: "schedule",
        id,
        expected_version: version,
        start: start.toISOString(),
        end: end.toISOString(),
        reason: reasonText,
        acknowledge_conflicts: acknowledged,
      });
      setResult(response);
      if (response.conflicts?.length) setConflicts(response.conflicts);
      if (response.fields?.reason)
        setErrors({ reason: response.fields.reason });
      if (response.ok) {
        router.push(`/panel/pedidos/${id}?saved=schedule`);
        router.refresh();
      }
    } catch {
      setResult({
        ok: false,
        message:
          "Se perdió la conexión. Lo elegido se conserva; revisa antes de reintentar.",
      });
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  const fmt = (d: Date) =>
    d
      .toLocaleString("es-MX", {
        weekday: "short",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
      .replace(".", "");
  const endLabel = end
    ? localDate(end) === day
      ? localTime(end)
      : fmt(end)
    : "—";

  return (
    <form ref={formRef} onSubmit={save} className={panel.docked} noValidate>
      <fieldset className={panel.chips}>
        <legend>Día</legend>
        {quickDays.map((d, i) => (
          <button
            key={d}
            type="button"
            className={panel.chip}
            aria-pressed={!otherDay && day === d}
            data-field={i === 0 ? "day" : undefined}
            onClick={() => {
              setOtherDay(false);
              pickDay(d);
            }}
          >
            {i === 0 ? "Hoy" : i === 1 ? "Mañana" : chipDay(d)}
          </button>
        ))}
        <button
          type="button"
          className={panel.chip}
          aria-pressed={otherDay}
          onClick={() => setOtherDay(true)}
        >
          Otro…
        </button>
      </fieldset>
      {otherDay && (
        <label className={styles.field}>
          Otra fecha
          <input
            type="date"
            value={day}
            onChange={(e) => pickDay(e.target.value)}
          />
        </label>
      )}
      <div className={styles.grid3}>
        <label className={styles.field}>
          Hora
          <input
            type="time"
            value={time}
            data-field="time"
            required
            aria-invalid={Boolean(errors.time)}
            aria-describedby={errors.time ? `${uid}-time` : undefined}
            onChange={(e) => {
              setTime(e.target.value);
              changeWindow();
            }}
          />
        </label>
        <label className={styles.field}>
          Dura
          <select
            value={minutes}
            onChange={(e) => {
              setMinutes(Number(e.target.value));
              changeWindow();
            }}
          >
            {DURATIONS.map((d) => (
              <option key={d.minutes} value={d.minutes}>
                {d.label}
              </option>
            ))}
          </select>
        </label>
        <div className={styles.field}>
          <span id={`${uid}-end-label`}>Termina</span>
          <output aria-labelledby={`${uid}-end-label`} className={styles.end}>
            {endLabel}
          </output>
        </div>
      </div>
      {errors.time && (
        <p id={`${uid}-time`} role="alert" className={styles.error}>
          {errors.time}
        </p>
      )}
      <p className={panel.muted}>Hora de este dispositivo.</p>
      <fieldset
        className={panel.chips}
        aria-describedby={errors.reason ? `${uid}-reason` : undefined}
      >
        <legend>
          Motivo {reasonRequired ? "(obligatorio)" : "(opcional)"}
        </legend>
        {REASONS.map((r, i) => (
          <button
            key={r}
            type="button"
            className={panel.chip}
            aria-pressed={reason === r}
            // With «Otro» the error belongs to its text box, not the first chip.
            data-field={i === 0 && reason !== "Otro" ? "reason" : undefined}
            onClick={() => setReason(reason === r ? "" : r)}
          >
            {r}
          </button>
        ))}
      </fieldset>
      {reason === "Otro" && (
        <label className={styles.field}>
          Escribe el motivo
          <input
            value={other}
            maxLength={200}
            onChange={(e) => setOther(e.target.value)}
            aria-invalid={Boolean(errors.reason)}
            aria-describedby={errors.reason ? `${uid}-reason` : undefined}
            data-field={errors.reason ? "reason" : undefined}
          />
        </label>
      )}
      {errors.reason && (
        <p id={`${uid}-reason`} role="alert" className={styles.error}>
          {errors.reason}
        </p>
      )}
      {conflicts.length > 0 && (
        <div
          className={panel.note}
          role="group"
          aria-label="Pedidos que chocan con la ventana"
        >
          <p>Choque con esta ventana (hora de Ciudad Juárez):</p>
          <ul>
            {conflicts.map((c) => (
              <li key={c.id}>
                <Link href={`/panel/pedidos/${c.id}`}>{c.folio}</Link>:{" "}
                {juarez(c.start)} a {juarez(c.end)}
              </li>
            ))}
          </ul>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={acknowledged}
              onChange={(e) => setAcknowledged(e.target.checked)}
            />
            Revisé los pedidos coincidentes y confirmo el cruce
          </label>
        </div>
      )}
      {result && !result.ok && (
        <p role="alert" className={styles.error}>
          {result.message}
        </p>
      )}
      {result?.code === "version_conflict" && (
        <button type="button" onClick={() => router.refresh()}>
          Actualizar
        </button>
      )}
      <div className={panel.dock}>
        <div aria-live="polite">
          Nueva: <b>{start ? `${fmt(start)}–${endLabel}` : "sin hora"}</b>
          <br />
          {reasonText || (reasonRequired ? "Falta el motivo" : "Sin motivo")}
        </div>
        <button type="submit" disabled={pending}>
          {pending ? "Guardando…" : "Guardar"}
        </button>
      </div>
    </form>
  );
}
