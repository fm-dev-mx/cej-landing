"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CONCRETE_OPTIONS,
  isConcreteOptionAvailable,
  COFFERED_SPECS,
} from "@/config/business";
import { calcVolumeFromArea, calcVolumeFromDimensions } from "@/lib/pricing";
import {
  submitCommand,
  lookupQuoteChoices,
  previewQuote,
  type ActionResult,
  type QuotePreviewResult,
} from "@/app/panel/actions";
import { money } from "@/lib/commercial/quote";
import type { QuoteInput } from "@/lib/commercial/schemas";
import type { CofferedSize } from "@/components/Calculator/types";
import CommandForm from "@/components/panel/CommandForm";
import { customerName } from "@/lib/panel/text";
import panel from "@/app/panel/panel.module.scss";
import styles from "./QuoteForm.module.scss";

interface Props {
  customers: {
    id: string;
    display_name: string;
    primary_phone_norm: string | null;
  }[];
  projects: {
    id: string;
    customer_id: string;
    name: string;
    address: string;
  }[];
  initial?: QuoteInput;
  quoteId?: string;
  version?: number;
  customerId?: string;
  projectId?: string;
  leadId?: number;
  customerCount?: number;
  projectCount?: number;
  /** Opens «Nuevo» on Pedido instead of Cotización. */
  startAsOrder?: boolean;
}

type Customer = Props["customers"][number];
type Project = Props["projects"][number];

export default function QuoteForm({
  customers,
  projects,
  initial,
  quoteId,
  version,
  customerId,
  projectId,
  leadId,
  customerCount = customers.length,
  projectCount = projects.length,
  startAsOrder = false,
}: Props) {
  const [direct, setDirect] = useState(!quoteId && startAsOrder);
  const [type, setType] = useState<"direct" | "pumped">(
    initial?.type ?? "direct",
  );
  const [customer, setCustomer] = useState(customerId ?? "");
  // No customer = generic quote; with a customer = formal quote. A revision of a
  // generic quote that already had this customer stays generic.
  const mode: "generic" | "formal" =
    customer &&
    !(quoteId && initial?.mode === "generic" && customer === customerId)
      ? "formal"
      : "generic";
  // A new capture for a known customer starts on their first obra.
  const startProject =
    projectId ??
    (customerId && !quoteId
      ? projects.find((p) => p.customer_id === customerId)?.id
      : undefined) ??
    "";
  const [selectedProject, setSelectedProject] = useState(startProject);
  const [volume, setVolume] = useState(
    initial?.volume !== undefined ? String(initial.volume) : "",
  );
  const [strength, setStrength] = useState(initial?.strength ?? "200");
  const [hasFiber, setHasFiber] = useState(Boolean(initial?.hasFiber));
  const [zone, setZone] = useState<"local" | "samalayuca">(
    initial?.zone ?? "local",
  );
  const [capacity, setCapacity] = useState(
    initial?.capacity !== undefined ? String(initial.capacity) : "7",
  );
  const [trucks, setTrucks] = useState(
    initial?.trucks !== undefined ? String(initial.trucks) : "",
  );
  const [truckReason, setTruckReason] = useState(initial?.truckReason ?? "");
  const [freightRate, setFreightRate] = useState(
    initial?.freightRate !== undefined ? String(initial.freightRate) : "1500",
  );
  const [discount, setDiscount] = useState(
    initial?.discount !== undefined ? String(initial.discount) : "0",
  );
  const [returnCharge, setReturnCharge] = useState(
    initial?.returnCharge ? String(initial.returnCharge) : "",
  );
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [lead, setLead] = useState(leadId !== undefined ? String(leadId) : "");
  const initialAddress =
    projects.find((p) => p.id === startProject)?.address ?? "";
  const [address, setAddress] = useState(initialAddress);
  // Last address copied from an obra: replaced when the obra changes, unlike a typed one.
  const autoAddress = useRef(initialAddress);

  const [result, setResult] = useState<ActionResult | null>(null);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const locked = useRef(false);
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);

  const [addedCustomers, setAddedCustomers] = useState<Customer[]>([]);
  const [addedProjects, setAddedProjects] = useState<Project[]>([]);
  const [searchChoices, setSearchChoices] = useState<{
    customers: Customer[];
    projects: Project[];
    customerCount: number;
    projectCount: number;
  } | null>(null);
  const choices = searchChoices ?? {
    customers,
    projects,
    customerCount,
    projectCount,
  };
  const [customerTerm, setCustomerTerm] = useState("");
  const [projectTerm, setProjectTerm] = useState("");
  const [lookupPending, setLookupPending] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const lookupVersion = useRef(0);
  const customerSelectRef = useRef<HTMLSelectElement>(null);

  const customerOptions = [
    ...choices.customers,
    ...addedCustomers.filter(
      (c) => !choices.customers.some((existing) => existing.id === c.id),
    ),
  ];
  const projectOptions = [
    ...choices.projects,
    ...addedProjects.filter(
      (p) => !choices.projects.some((existing) => existing.id === p.id),
    ),
  ].filter((p) => p.customer_id === customer);

  function selectProject(id: string, known: Project[]) {
    setSelectedProject(id);
    const next = known.find((p) => p.id === id)?.address ?? "";
    if (address.trim() === "" || address === autoAddress.current) {
      autoAddress.current = next;
      setAddress(next);
    }
  }

  // Live total preview
  const [preview, setPreview] = useState<QuotePreviewResult | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewSeq = useRef(0);

  const volNum = Number(volume);
  const capNum = Number(capacity);
  const previewMissing =
    !volume || isNaN(volNum) || volNum <= 0
      ? "falta indicar el volumen solicitado"
      : zone === "samalayuca" && (!capacity || isNaN(capNum) || capNum <= 0)
        ? "falta indicar la capacidad de transporte"
        : "";

  useEffect(() => {
    if (previewMissing) {
      return;
    }
    const seq = ++previewSeq.current;

    const timer = setTimeout(async () => {
      setPreviewLoading(true);
      try {
        const res = await previewQuote({
          volume: volNum,
          strength,
          type,
          hasFiber,
          zone,
          capacity: zone === "samalayuca" ? Number(capacity) || 7 : 7,
          trucks: zone === "samalayuca" && trucks ? Number(trucks) : undefined,
          truckReason: zone === "samalayuca" ? truckReason : "",
          freightRate:
            zone === "samalayuca" ? Number(freightRate) || 1500 : 1500,
          discount: Number(discount) || 0,
          reason,
          mode,
        });
        if (seq === previewSeq.current) {
          setPreview(res.ok ? res : null);
        }
      } catch {
        if (seq === previewSeq.current) {
          setPreview(null);
        }
      } finally {
        if (seq === previewSeq.current) {
          setPreviewLoading(false);
        }
      }
    }, 150);

    return () => clearTimeout(timer);
  }, [
    previewMissing,
    volNum,
    strength,
    type,
    hasFiber,
    zone,
    capacity,
    trucks,
    truckReason,
    freightRate,
    discount,
    reason,
    mode,
  ]);

  async function lookup(selectedCustomer = customer, term = customerTerm) {
    const v = ++lookupVersion.current;
    setLookupPending(true);
    setLookupError("");
    try {
      const res = await lookupQuoteChoices({
        customerTerm: term,
        projectTerm,
        customerId: selectedCustomer || undefined,
      });
      if (v === lookupVersion.current) {
        setSearchChoices(res);
        if (selectedCustomer) {
          const custProjects = [
            ...res.projects,
            ...addedProjects.filter((p) => p.customer_id === selectedCustomer),
          ].filter((p) => p.customer_id === selectedCustomer);
          if (custProjects.length > 0 && !selectedProject) {
            selectProject(custProjects[0].id, custProjects);
          }
        }
      }
      return res;
    } catch {
      if (v === lookupVersion.current)
        setLookupError(
          "No se pudo buscar. Conservamos tu captura; vuelve a intentar.",
        );
    } finally {
      if (v === lookupVersion.current) setLookupPending(false);
    }
  }

  function handleCustomerSelect(
    newCustomerId: string,
    currentChoices = choices,
  ) {
    setCustomer(newCustomerId);
    setLocalErrors((prev) => ({ ...prev, customer: "" }));
    if (!newCustomerId) {
      selectProject("", []);
      return;
    }
    const matchingProjects = [
      ...currentChoices.projects,
      ...addedProjects.filter((p) => p.customer_id === newCustomerId),
    ].filter((p) => p.customer_id === newCustomerId);
    selectProject(matchingProjects[0]?.id ?? "", matchingProjects);
    void lookup(newCustomerId);
  }

  function changeType(next: "direct" | "pumped") {
    setType(next);
    if (!isConcreteOptionAvailable(strength, next)) {
      const first = CONCRETE_OPTIONS.find((o) =>
        isConcreteOptionAvailable(o.value, next),
      );
      if (first) setStrength(first.value);
    }
  }

  // «Calcular por medidas»: geometric helpers only; the price is still computed on the server.
  const [measures, setMeasures] = useState({
    length: "",
    width: "",
    thickness: "10",
    area: "",
    coffered: "7" as CofferedSize,
  });
  const [assisted, setAssisted] = useState("");

  function applyVolume(calculated: number, note: string) {
    if (calculated > 0) {
      const rounded = Math.round(calculated * 100) / 100;
      setVolume(String(rounded));
      setAssisted(`${note} Volumen: ${rounded} m³.`);
    } else {
      setAssisted("Escribe medidas mayores que cero.");
    }
  }

  function measureByDimensions() {
    applyVolume(
      calcVolumeFromDimensions({
        lengthM: Number(measures.length),
        widthM: Number(measures.width),
        hasCofferedSlab: false,
        cofferedSize: null,
        manualThicknessCm: Number(measures.thickness),
      }),
      `${measures.length} × ${measures.width} m × ${measures.thickness} cm.`,
    );
  }

  function measureByCoffered() {
    applyVolume(
      calcVolumeFromArea({
        areaM2: Number(measures.area),
        hasCofferedSlab: true,
        cofferedSize: measures.coffered,
      }),
      `${COFFERED_SPECS[measures.coffered].label} es dimensión del casetón; no es espesor de concreto ni un producto agregado a la venta.`,
    );
  }

  function focusFirstError() {
    requestAnimationFrame(() => {
      rootRef.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"]')
        ?.focus();
    });
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const errors: Record<string, string> = {};
    if (direct && !customer) errors.customer = "Elige el cliente del pedido.";
    if (direct && address.trim().length < 5)
      errors.address = "Escribe la dirección de entrega (5 letras o más).";
    setLocalErrors(errors);
    if (Object.keys(errors).length > 0) {
      setResult(null);
      focusFirstError();
      return;
    }
    locked.current = true;
    setPending(true);
    setResult(null);

    const input = {
      volume: Number(volume),
      strength,
      type,
      hasFiber,
      zone,
      capacity: zone === "samalayuca" ? Number(capacity) || 7 : 7,
      trucks: zone === "samalayuca" && trucks ? Number(trucks) : undefined,
      truckReason: zone === "samalayuca" ? truckReason : "",
      freightRate: zone === "samalayuca" ? Number(freightRate) || 1500 : 1500,
      discount: Number(discount) || 0,
      // Only a quote announces it; a direct order has no document to show it.
      returnCharge:
        !direct && returnCharge ? Number(returnCharge) : undefined,
      reason,
      mode,
    };
    const identity = customer
      ? {
          customer_id: customer,
          project_id: selectedProject || undefined,
        }
      : {};
    try {
      const response = await submitCommand(
        direct
          ? { kind: "order", input, ...identity, address }
          : {
              kind: "quote",
              input,
              ...identity,
              ...(quoteId ? { id: quoteId, expected_version: version } : {}),
              ...(customer && lead ? { lead_id: Number(lead) } : {}),
            },
      );
      setResult(response);
      if (response.ok) {
        router.push(
          `/panel/${direct ? "pedidos" : "cotizaciones"}/${response.id}`,
        );
        router.refresh();
      } else if (response.fields) {
        focusFirstError();
      }
    } catch {
      setResult({
        ok: false,
        message:
          "No se pudo conectar. Conservamos los datos; revisa antes de reintentar.",
      });
    } finally {
      locked.current = false;
      setPending(false);
    }
  }

  const fieldError = (key: string) => result?.fields?.[`input.${key}`];
  const error = (key: string) =>
    fieldError(key) && (
      <small role="alert" className={styles.error}>
        {fieldError(key)}
      </small>
    );
  const hasExtrasError = [
    "zone",
    "capacity",
    "trucks",
    "truckReason",
    "freightRate",
    "discount",
    "returnCharge",
    "reason",
  ].some((key) => fieldError(key));

  const saveLabel = direct
    ? "Guardar pedido"
    : quoteId
      ? "Guardar revisión"
      : "Ver cotización";
  const volumeText = volume && volNum > 0 ? `${volume} m³` : "— m³";
  const totalText = previewMissing
    ? "Falta el volumen"
    : preview?.ok
      ? `${money(preview.total ?? 0)}${preview.pending_tax ? " provisional" : ""}`
      : previewLoading
        ? "Calculando…"
        : "—";

  return (
    <div ref={rootRef} className={`${styles.root} ${panel.docked}`}>
      {!quoteId && (
        <div
          className={styles.segmented}
          role="group"
          aria-label="Qué vas a capturar"
        >
          <button
            type="button"
            aria-pressed={!direct}
            onClick={() => setDirect(false)}
          >
            Cotización
          </button>
          <button
            type="button"
            aria-pressed={direct}
            onClick={() => setDirect(true)}
          >
            Pedido
          </button>
        </div>
      )}

      <section className={styles.section} aria-labelledby="qf-customer">
        <h2 id="qf-customer">
          Cliente{" "}
          <small>
            {direct
              ? "(obligatorio en pedidos)"
              : mode === "formal"
                ? "· cotización formal"
                : customer
                  ? "· sigue genérica"
                  : "(opcional) · sin cliente es genérica"}
          </small>
        </h2>
        <div className={panel.search}>
          <label>
            <span className={panel.visuallyHidden}>
              Buscar cliente por nombre o teléfono
            </span>
            <input
              type="search"
              placeholder="Nombre o teléfono"
              value={customerTerm}
              onChange={(e) => setCustomerTerm(e.target.value)}
              onKeyDown={async (e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  const res = await lookup(customer, customerTerm);
                  customerSelectRef.current?.focus();
                  if (res?.customers?.length === 1 && !customer) {
                    handleCustomerSelect(res.customers[0].id, res);
                  }
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  customerSelectRef.current?.focus();
                }
              }}
            />
          </label>
          <button
            type="button"
            className={panel.buttonSecondary}
            disabled={lookupPending}
            onClick={() => lookup()}
          >
            Buscar
          </button>
        </div>
        {choices.customerCount > choices.customers.length && (
          <p className={styles.hint}>
            Clientes: {choices.customers.length} de {choices.customerCount}.
            Refina la búsqueda si faltan resultados.
          </p>
        )}
        {lookupError && <p role="alert">{lookupError}</p>}
        <label className={styles.field}>
          <span className={panel.visuallyHidden}>Cliente</span>
          <select
            ref={customerSelectRef}
            value={customer}
            onChange={(e) => handleCustomerSelect(e.target.value)}
            aria-invalid={Boolean(localErrors.customer)}
            aria-describedby={
              localErrors.customer ? "qf-customer-error" : undefined
            }
          >
            <option value="">
              {direct
                ? "Elige un cliente"
                : "Sin cliente · cotización genérica"}
            </option>
            {customerOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {customerName(c.display_name)} ·{" "}
                {c.primary_phone_norm ?? "sin teléfono"}
              </option>
            ))}
          </select>
        </label>
        {localErrors.customer && (
          <small id="qf-customer-error" role="alert" className={styles.error}>
            {localErrors.customer}
          </small>
        )}

        {customer && (
          <fieldset className={`${panel.chips} ${panel.chipsScroll}`}>
            <legend>Obra</legend>
            <button
              type="button"
              className={panel.chip}
              aria-pressed={selectedProject === ""}
              onClick={() => selectProject("", projectOptions)}
            >
              Sin obra
            </button>
            {projectOptions.map((p) => (
              <button
                key={p.id}
                type="button"
                className={panel.chip}
                aria-pressed={selectedProject === p.id}
                onClick={() => selectProject(p.id, projectOptions)}
              >
                {p.name}
              </button>
            ))}
          </fieldset>
        )}
        {customer && choices.projectCount > choices.projects.length && (
          <label className={styles.field}>
            Buscar otra obra del cliente
            <input
              type="search"
              value={projectTerm}
              onChange={(e) => setProjectTerm(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void lookup(customer);
                }
              }}
            />
          </label>
        )}
        {direct && (
          <>
            <label className={styles.field}>
              Dirección de entrega
              <input
                name="address"
                autoComplete="street-address"
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value);
                  setLocalErrors((prev) => ({ ...prev, address: "" }));
                }}
                aria-invalid={Boolean(localErrors.address)}
                aria-describedby={
                  localErrors.address ? "qf-address-error" : undefined
                }
              />
            </label>
            {localErrors.address && (
              <small
                id="qf-address-error"
                role="alert"
                className={styles.error}
              >
                {localErrors.address}
              </small>
            )}
          </>
        )}
        <details className={panel.fold}>
          <summary>Cliente u obra nuevos</summary>
          <CommandForm
            kind="customer"
            fields={[
              {
                name: "name",
                label: "Nombre del nuevo cliente",
                required: true,
              },
              {
                name: "phone",
                label: "Teléfono del nuevo cliente (opcional)",
              },
            ]}
            label="Crear y elegir cliente"
            onSaved={(r, data) => {
              if (r.id) {
                const newCust = {
                  id: r.id!,
                  display_name: String(data.name),
                  primary_phone_norm: String(data.phone) || null,
                };
                setAddedCustomers((prev) => [...prev, newCust]);
                handleCustomerSelect(r.id!, {
                  ...choices,
                  customers: [newCust, ...choices.customers],
                });
              }
            }}
          />
          {customer && (
            <CommandForm
              kind="project"
              payload={{ customer_id: customer }}
              fields={[
                {
                  name: "name",
                  label: "Nombre de la nueva obra",
                  required: true,
                },
                {
                  name: "address",
                  label: "Dirección de la nueva obra",
                  required: true,
                },
              ]}
              label="Crear y elegir obra"
              onSaved={(r, data) => {
                if (r.id) {
                  const created = {
                    id: r.id!,
                    customer_id: customer,
                    name: String(data.name),
                    address: String(data.address),
                  };
                  setAddedProjects((prev) => [...prev, created]);
                  selectProject(created.id, [created]);
                }
              }}
            />
          )}
        </details>
      </section>

      <form onSubmit={save} className={styles.form} noValidate>
        <label className={styles.field}>
          Volumen solicitado (m³)
          <input
            name="volume"
            type="number"
            inputMode="decimal"
            min="0.001"
            step="any"
            value={volume}
            onChange={(e) => setVolume(e.target.value)}
            aria-invalid={Boolean(fieldError("volume"))}
          />
        </label>
        {error("volume")}
        <details className={panel.fold}>
          <summary>Calcular por medidas</summary>
          <div className={styles.grid3}>
            <label className={styles.field}>
              Largo (m)
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={measures.length}
                onChange={(e) =>
                  setMeasures({ ...measures, length: e.target.value })
                }
              />
            </label>
            <label className={styles.field}>
              Ancho (m)
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={measures.width}
                onChange={(e) =>
                  setMeasures({ ...measures, width: e.target.value })
                }
              />
            </label>
            <label className={styles.field}>
              Espesor (cm)
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={measures.thickness}
                onChange={(e) =>
                  setMeasures({ ...measures, thickness: e.target.value })
                }
              />
            </label>
          </div>
          <button
            type="button"
            className={panel.buttonSecondary}
            onClick={measureByDimensions}
          >
            Usar estas medidas
          </button>
          <p className={styles.hint}>Losa con casetón:</p>
          <div className={styles.grid2}>
            <label className={styles.field}>
              Área (m²)
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={measures.area}
                onChange={(e) =>
                  setMeasures({ ...measures, area: e.target.value })
                }
              />
            </label>
            <label className={styles.field}>
              Casetón
              <select
                value={measures.coffered}
                onChange={(e) =>
                  setMeasures({
                    ...measures,
                    coffered: e.target.value as CofferedSize,
                  })
                }
              >
                <option value="7">7 cm · 0.085 m³/m²</option>
                <option value="10">10 cm · 0.108 m³/m²</option>
              </select>
            </label>
          </div>
          <button
            type="button"
            className={panel.buttonSecondary}
            onClick={measureByCoffered}
          >
            Usar el área con casetón
          </button>
          <p role="status" className={styles.hint}>
            {assisted}
          </p>
        </details>

        <fieldset className={`${panel.chips} ${panel.chipsScroll}`}>
          <legend>Concreto</legend>
          {CONCRETE_OPTIONS.filter((o) =>
            isConcreteOptionAvailable(o.value, type),
          ).map((o) => (
            <button
              key={o.value}
              type="button"
              className={panel.chip}
              aria-pressed={strength === o.value}
              onClick={() => setStrength(o.value)}
            >
              {o.label}
            </button>
          ))}
        </fieldset>
        <fieldset className={panel.chips}>
          <legend>Servicio</legend>
          <button
            type="button"
            className={panel.chip}
            aria-pressed={type === "direct"}
            onClick={() => changeType("direct")}
          >
            Tiro directo
          </button>
          <button
            type="button"
            className={panel.chip}
            aria-pressed={type === "pumped"}
            onClick={() => changeType("pumped")}
          >
            Bombeado
          </button>
        </fieldset>

        <details className={panel.fold} open={hasExtrasError || undefined}>
          <summary>Fibra, zona, descuento, regreso o excepción</summary>
          <label className={styles.check}>
            <input
              type="checkbox"
              name="hasFiber"
              checked={hasFiber}
              onChange={(e) => setHasFiber(e.target.checked)}
            />
            Fibra de polipropileno · tarifa de catálogo por m³
          </label>
          <label className={styles.field}>
            Zona
            <select
              name="zone"
              value={zone}
              onChange={(e) =>
                setZone(e.target.value as "local" | "samalayuca")
              }
              aria-invalid={Boolean(fieldError("zone"))}
            >
              <option value="local">
                Local · sin regla adicional de Samalayuca
              </option>
              <option value="samalayuca">Samalayuca</option>
            </select>
          </label>
          {error("zone")}
          {zone === "samalayuca" && (
            <>
              <p className={styles.hint}>
                Para Samalayuca: camiones necesarios según volumen y capacidad,
                más uno si el servicio es bombeado. El tratamiento de IVA
                pendiente deja la oferta en borrador.
              </p>
              <label className={styles.field}>
                Capacidad de referencia (m³)
                <input
                  type="number"
                  name="capacity"
                  min="0.001"
                  step="any"
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                  aria-invalid={Boolean(fieldError("capacity"))}
                />
              </label>
              {error("capacity")}
              <label className={styles.field}>
                Camiones efectivos (opcional)
                <input
                  type="number"
                  name="trucks"
                  min="1"
                  step="1"
                  value={trucks}
                  onChange={(e) => setTrucks(e.target.value)}
                  aria-invalid={Boolean(fieldError("trucks"))}
                />
              </label>
              {error("trucks")}
              <label className={styles.field}>
                Motivo del ajuste operativo
                <input
                  name="truckReason"
                  value={truckReason}
                  onChange={(e) => setTruckReason(e.target.value)}
                  aria-invalid={Boolean(fieldError("truckReason"))}
                />
              </label>
              {error("truckReason")}
              <label className={styles.field}>
                Tarifa de flete Samalayuca por camión (MXN)
                <input
                  type="number"
                  name="freightRate"
                  min="0.01"
                  step="0.01"
                  value={freightRate}
                  onChange={(e) => setFreightRate(e.target.value)}
                  aria-invalid={Boolean(fieldError("freightRate"))}
                />
              </label>
              {error("freightRate")}
            </>
          )}
          <label className={styles.field}>
            Descuento en concreto y fibra (MXN)
            <input
              type="number"
              name="discount"
              min="0"
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
              aria-invalid={Boolean(fieldError("discount"))}
            />
          </label>
          {error("discount")}
          {!direct && (
            <>
              <label className={styles.field}>
                Cargo por regreso del camión, con IVA (MXN por camión, opcional)
                <input
                  type="number"
                  name="returnCharge"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={returnCharge}
                  onChange={(e) => setReturnCharge(e.target.value)}
                  aria-invalid={Boolean(fieldError("returnCharge"))}
                  aria-describedby="qf-return-charge-hint"
                />
              </label>
              {error("returnCharge")}
              <p id="qf-return-charge-hint" className={styles.hint}>
                Sale en la cotización, pero no se suma al total. Si no se
                informa aquí o por WhatsApp antes de que el cliente acepte, no
                se puede cobrar.
              </p>
            </>
          )}
          <label className={styles.field}>
            Motivo de excepción económica
            <textarea
              name="reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              aria-invalid={Boolean(fieldError("reason"))}
            />
          </label>
          {error("reason")}
          {customer && !direct && (
            <label className={styles.field}>
              Folio de solicitud real (opcional)
              <input
                type="number"
                min="1"
                step="1"
                name="lead"
                value={lead}
                onChange={(e) => setLead(e.target.value)}
              />
            </label>
          )}
          <p className={styles.hint}>
            Los precios se calculan en el servidor con el catálogo de la web. Un
            descuento o tarifa fuera de catálogo pide autorización.
          </p>
        </details>

        <div className={styles.livePreview} aria-live="polite">
          {previewMissing ? (
            <p className={styles.previewProvisional}>
              Total provisional: {previewMissing}
            </p>
          ) : preview?.ok ? (
            <>
              <p>
                Subtotal: {money(preview.subtotal ?? 0)} · IVA
                {preview.pending_tax ? " conocido (flete pendiente)" : ""}:{" "}
                {money(preview.vat ?? 0)}
              </p>
              <p className={styles.previewTotal}>
                Total{preview.pending_tax ? " provisional" : ""}:{" "}
                {money(preview.total ?? 0)} MXN
              </p>
              {!direct && Number(returnCharge) > 0 && (
                <p>
                  Regreso del camión, solo si aplica:{" "}
                  {money(Number(returnCharge))} por camión (no incluido en el
                  total)
                </p>
              )}
              {preview.pending_tax && (
                <p className={styles.previewWarning}>
                  El flete a Samalayuca tiene IVA pendiente de confirmación.
                </p>
              )}
              {preview.needs_approval && (
                <p className={styles.previewWarning}>
                  Requiere autorización de un administrador (descuento o tarifa
                  fuera de catálogo).
                </p>
              )}
            </>
          ) : previewLoading ? (
            <p>Calculando total…</p>
          ) : null}
        </div>
        {result && !result.ok && (
          <p role="alert" className={styles.error}>
            {result.message}
          </p>
        )}

        <div className={panel.dock}>
          <div>
            <b>{volumeText}</b> · {totalText}
            <br />
            {direct ? "Pedido" : customer ? "Formal" : "Genérica"} ·{" "}
            {type === "pumped" ? "Bombeado" : "Tiro directo"}
          </div>
          <button disabled={pending}>
            {pending ? "Guardando…" : saveLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
