// app/(marketing)/terminos/page.tsx
import { Metadata } from "next";
import Link from "next/link";
import {
    BUSINESS_INFO,
    MIN_M3_BY_TYPE,
    MIN_M3_OVERRIDES,
    QUOTE_VALIDITY_DAYS,
    getConcreteOptionLabel,
} from "@/config/business";
import type { ConcreteOption } from "@/components/Calculator/types";
import styles from "./Terms.module.scss";

export const metadata: Metadata = {
    title: "Términos y Condiciones",
    description: "Condiciones de servicio, uso de calculadora y políticas de entrega.",
    robots: "index, follow",
    alternates: { canonical: "/terminos" },
};

export default function TermsPage() {
    const emailLink = <a href={`mailto:${BUSINESS_INFO.email}`}>{BUSINESS_INFO.email}</a>;
    const minimumOverrides = Object.entries(MIN_M3_OVERRIDES) as [ConcreteOption, number][];

    return (
        <div className={styles.wrapper}>
            <div className={styles.container}>
                <header className={styles.header}>
                    <h1 className={styles.title}>Términos y Condiciones de Servicio</h1>
                    <p className={styles.subtitle}>Reglas claras para un servicio excelente.</p>
                    <p className={styles.subtitle}>
                        {BUSINESS_INFO.legalName}, con nombre comercial {BUSINESS_INFO.name}. Última actualización: 21 de diciembre de 2026. Aplican a los pedidos confirmados desde su publicación en esta página.
                    </p>
                </header>

                <section className={styles.content}>

                    {/* CRITICAL: Calculator Disclaimer */}
                    <div className={styles.disclaimerBox}>
                        <h3>⚠️ Aviso Importante sobre la Volumetría</h3>
                        <p>
                            La calculadora de este sitio es gratuita y da una <strong>estimación</strong> con los datos que captures. El volumen real puede variar por el terreno, la cimbra, el desperdicio en obra o las medidas.
                        </p>
                        <p>
                            Revisa las medidas de tu obra antes de confirmar el pedido. Si lo prefieres, pide una visita técnica opcional; si tiene costo, te lo informamos por escrito antes de hacerla. Si nosotros medimos o entregamos de menos, aplica la sección 5.
                        </p>
                    </div>

                    <article>
                        <h2>1. Pedidos y Cantidades Mínimas</h2>
                        <p>
                            Para garantizar la operatividad y calidad del servicio, establecemos los siguientes pedidos mínimos:
                        </p>
                        <ul>
                            <li><strong>Tiro Directo:</strong> Mínimo {MIN_M3_BY_TYPE.direct} m³.</li>
                            <li><strong>Servicio de Bomba:</strong> Mínimo {MIN_M3_BY_TYPE.pumped} m³.</li>
                            {minimumOverrides.map(([option, minimum]) => (
                                <li key={option}>
                                    <strong>Excepción, {getConcreteOptionLabel(option)}:</strong> Mínimo {minimum} m³.
                                </li>
                            ))}
                        </ul>
                        <p>
                            Un pedido menor a estas cantidades está sujeto a disponibilidad y puede llevar un cargo adicional (&quot;falso flete&quot; o &quot;vacío&quot;), que te informamos por escrito antes de que aceptes.
                        </p>
                    </article>

                    <article>
                        <h2>2. Precio, Aceptación y Pago</h2>
                        <p>
                            Tu cotización formal muestra el total con IVA y tiene una vigencia de {QUOTE_VALIDITY_DAYS} días. Antes de que la aceptes te informamos por escrito, en la cotización o por WhatsApp, el monto de cualquier otro cargo que pueda aplicar: pedido menor al mínimo, visita técnica o regreso del camión. El pedido queda confirmado cuando aceptas por WhatsApp la cotización y estos términos.
                        </p>
                        <p>
                            <strong>El cargo que no te informemos por escrito antes de aceptar no se cobra</strong>, salvo los daños descritos en la sección 3.
                        </p>
                        <p>
                            El pago se realiza de preferencia 24 horas antes del colado, en efectivo, tarjeta o transferencia. Puede hacerse en la oficina o al hacer la volumetría (cuando aplique).
                        </p>
                    </article>

                    <article>
                        <h2>3. Entrega y Acceso a la Obra</h2>
                        <p>
                            Antes de cargar el camión confirmamos contigo por WhatsApp la hora y las condiciones de la obra. Te toca revisar que haya:
                        </p>
                        <ul>
                            <li><strong>Paso libre:</strong> sin cables eléctricos (de cualquier voltaje), otros cables ni estructuras que impidan o pongan en riesgo la operación de las unidades o de la pluma.</li>
                            <li><strong>Piso firme:</strong> suelo compactado que soporte el peso de las unidades.</li>
                            <li><strong>Permisos:</strong> cualquier permiso municipal necesario para bloquear parcialmente la calle durante el colado.</li>
                        </ul>
                        <p>
                            Si el camión llega y no puede descargar por una causa tuya, el operador te avisa y espera hasta 30 minutos. Si no se resuelve, se cobra solo el concreto de ese camión que ya no se pueda usar, más el cargo por regreso, solo si te informamos su monto antes de que aceptaras. El resto del pedido se reprograma o se devuelve. No se cobra nada si ya habíamos aprobado ese acceso y seguía igual.
                        </p>
                        <p>
                            Si el operador te advierte que un paso es riesgoso, pides continuar y el camión se atasca o se daña por eso, pagas la grúa o la reparación, con comprobante. Si el error es del operador, lo pagamos nosotros.
                        </p>
                    </article>

                    <article>
                        <h2>4. Cancelaciones y Cambios de Fecha</h2>
                        <p>
                            El colado puede programarse incluso de un día para otro, según disponibilidad. Si necesitas cancelar o cambiar la fecha, te pedimos avisar con 24 horas.
                        </p>
                        <ul>
                            <li><strong>Si el camión no ha cargado:</strong> no pagas nada por cancelar o cambiar la fecha.</li>
                            <li><strong>Si el camión ya cargó:</strong> se cobra el concreto que ya no se pueda usar. El regreso se cobra solo si el camión ya salió y te informamos su monto antes de que aceptaras.</li>
                            <li><strong>Devoluciones:</strong> te devolvemos lo que corresponda en máximo 5 días hábiles y por el mismo medio de pago.</li>
                        </ul>
                        <p>
                            Si el colado no puede hacerse por clima u otra causa ajena a ambos, se reprograma sin cargos o se te devuelve lo pagado.
                        </p>
                    </article>

                    <article>
                        <h2>5. Garantía: Si la Falla Es Nuestra</h2>
                        <ul>
                            <li><strong>Entrega:</strong> la hora de llegada tiene 30 minutos de tolerancia y te avisamos si habrá un retraso mayor. Si no llegamos el día acordado, eliges nueva fecha o devolución completa.</li>
                            <li><strong>Resistencia:</strong> si un laboratorio acreditado confirma que el concreto no dio la resistencia contratada, eliges reposición o devolución, y pagamos el estudio. No aplica si se demuestra que en la obra se agregó agua o no se curó bien el concreto.</li>
                            <li><strong>Volumen:</strong> si faltó concreto porque medimos o entregamos de menos, lo completamos lo antes posible, al mismo precio por m³ y sin cargos extra. Lo que ya pagaste no se cobra otra vez.</li>
                        </ul>
                        <p>
                            Puedes reclamar hasta un año después del colado. Cuando la causa es nuestra, te corresponde además la bonificación que marca la Ley Federal de Protección al Consumidor, de al menos 20 % de lo pagado.
                        </p>
                    </article>

                    <article>
                        <h2>6. Quejas y Datos Personales</h2>
                        <p>
                            Escríbenos a {emailLink} con tu nombre, tu teléfono y lo que pasó. Resolvemos las quejas en máximo 15 días. También puedes acudir a la Procuraduría Federal del Consumidor (Profeco).
                        </p>
                        <p>
                            El uso de tus datos se explica en el <Link href="/aviso-de-privacidad">Aviso de Privacidad</Link>.
                        </p>
                    </article>

                    <article>
                        <h2>7. Jurisdicción</h2>
                        <p>
                            Para la interpretación y cumplimiento de los presentes términos, las partes se someten a la jurisdicción de los tribunales competentes en <strong>{BUSINESS_INFO.address.city}, Chihuahua</strong>, renunciando a cualquier otro fuero que pudiera corresponderles por razón de sus domicilios presentes o futuros.
                        </p>
                    </article>

                </section>
            </div>
        </div>
    );
}
