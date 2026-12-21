// app/(marketing)/aviso-de-privacidad/page.tsx
import { Metadata } from "next";
import { BUSINESS_INFO } from "@/config/business";
import styles from "./Privacy.module.scss";

export const metadata: Metadata = {
    title: "Aviso de Privacidad",
    description: "Política de tratamiento de datos personales y uso de cookies.",
    robots: "index, follow",
    alternates: { canonical: "/aviso-de-privacidad" },
};

// This notice describes what the code does today. Update it when tracking,
// browser storage or the captured data change.
export default function PrivacyPage() {
    const { name, legalName, address, email } = BUSINESS_INFO;
    // PENDIENTE: la colonia y el código postal de la oficina no están confirmados
    // (docs/commercial-profile.md). No usar los de la planta.
    const fullAddress = `${address.street}, ${address.city}, Chihuahua, México`;
    const emailLink = <a href={`mailto:${email}`}>{email}</a>;

    return (
        <div className={styles.wrapper}>
            <div className={styles.container}>
                <header className={styles.header}>
                    <h1 className={styles.title}>Aviso de Privacidad Integral</h1>
                    <p className={styles.lastUpdated}>Última actualización: 21 de diciembre de 2026</p>
                </header>

                <section className={styles.content}>
                    <p className={styles.intro}>
                        <strong>{legalName}</strong>, con nombre comercial {name} (&quot;El Responsable&quot;), con domicilio en {fullAddress}, es responsable del tratamiento de tus datos personales.
                    </p>

                    <article>
                        <h2>1. Datos que tratamos</h2>
                        <ul>
                            <li><strong>Formularios del sitio:</strong> nombre, teléfono y los datos de tu cotización o pedido (producto, volumen, servicio, importes y la información que captures en la calculadora), junto con la fecha en que aceptaste este aviso.</li>
                            <li><strong>Origen de la visita:</strong> identificadores de visitante y de sesión y, cuando existen, los datos de campaña del enlace (parámetros UTM y el identificador de clic de Facebook).</li>
                            <li><strong>Datos técnicos de navegación:</strong> dirección IP, tipo de navegador y dispositivo, páginas visitadas, interacciones y datos de rendimiento, que reciben los servicios descritos en la sección 4 y nuestro proveedor de alojamiento.</li>
                            <li><strong>Contacto por teléfono, WhatsApp, correo, chat o en la oficina:</strong> nombre, teléfono, lo que nos escribas o nos digas y, para atender tu pedido, nombre y domicilio de la obra, dirección de entrega, cotizaciones, pedidos, seguimiento y registro de pagos (importe, forma de pago, fecha y referencia).</li>
                        </ul>
                        <p>No solicitamos datos personales sensibles.</p>
                    </article>

                    <article>
                        <h2>2. Para qué los usamos</h2>
                        <p><strong>Finalidades necesarias para atenderte:</strong></p>
                        <ul>
                            <li>Responder tu solicitud, cotizar y dar seguimiento a tu cotización.</li>
                            <li>Vender y suministrar concreto, y coordinar la entrega y el servicio de bombeo.</li>
                            <li>Cobrar, registrar pagos y, en su caso, facturar.</li>
                            <li>Comunicarnos contigo por teléfono o WhatsApp sobre tu solicitud o pedido.</li>
                        </ul>
                        <p><strong>Finalidades secundarias, que no son necesarias para atenderte:</strong></p>
                        <ul>
                            <li>Enviarte promociones y otra información comercial.</li>
                            <li>Medir las visitas, el uso y el rendimiento del sitio.</li>
                            <li>Medir los resultados de nuestra publicidad.</li>
                        </ul>
                        <p>
                            Puedes oponerte a las finalidades secundarias desde ahora o en cualquier momento. Negarte no afecta tu cotización ni tu pedido.
                        </p>
                    </article>

                    <article>
                        <h2>3. Cómo limitar el uso de tus datos</h2>
                        <ul>
                            <li><strong>Promociones:</strong> escribe a {emailLink} e indica el teléfono o correo en el que no quieres recibirlas.</li>
                            <li><strong>Medición y publicidad:</strong> el sitio no tiene por ahora un botón para desactivar las herramientas de la sección 4. Puedes bloquear o borrar las cookies y los datos del sitio desde tu navegador, usar un bloqueador de rastreo y ajustar tus preferencias de anuncios en tu cuenta de Meta o de Google.</li>
                        </ul>
                    </article>

                    <article>
                        <h2>4. Cookies, almacenamiento del navegador, medición y contenido externo</h2>
                        <ul>
                            <li><strong>Identificador de visitante:</strong> la cookie <code>cej_visitor_id</code>, con duración de 365 días.</li>
                            <li><strong>Identificador de sesión:</strong> se guarda en tu navegador mientras dura la sesión.</li>
                            <li><strong>Almacenamiento local:</strong> los datos de campaña del enlace, registrados la primera vez que abres el formulario de cotización de la calculadora, tu carrito, tu historial de cálculos, un identificador y tus preferencias. Tu nombre y teléfono se guardan ahí solo si dejas activada la opción de guardar tus datos. Permanecen hasta que borres los datos del sitio en tu navegador.</li>
                            <li><strong>Meta Pixel:</strong> envía a Meta desde tu navegador las visitas a las páginas, los clics para contactarnos por WhatsApp o teléfono y el envío de una solicitud (con el importe estimado, el producto o tipo de solicitud y un identificador del evento). Meta puede usar sus propias cookies y recibe datos técnicos como tu dirección IP y navegador. Los eventos que programa el sitio no incluyen tu nombre ni tu teléfono. Si más adelante queremos compartir tu teléfono con Meta, te pediremos permiso en una casilla opcional, que aparecerá sin marcar. Podrás cotizar sin marcarla y retirar el permiso cuando quieras.</li>
                            <li><strong>Google Analytics:</strong> cuando está activado, mide las visitas y el uso del sitio, y puede usar sus propias cookies.</li>
                            <li><strong>Vercel Analytics y Speed Insights:</strong> miden las visitas y el rendimiento del sitio.</li>
                            <li><strong>Mapa, video e imágenes externos:</strong> el sitio muestra un mapa de Google Maps y carga video e imágenes alojados en Cloudinary. Al cargarlos, esos servicios reciben datos técnicos como tu dirección IP, tu navegador y la página desde la que se piden, y Google puede usar sus propias cookies.</li>
                        </ul>
                    </article>

                    <article>
                        <h2>5. Quién más recibe tus datos</h2>
                        <p>
                            Usamos proveedores de tecnología que tratan datos para que el sitio y nuestro registro de clientes funcionen, entre ellos Vercel (alojamiento y medición) y Supabase (base de datos).
                        </p>
                        <p>
                            Meta, Google y Cloudinary reciben datos mediante las herramientas y el contenido externo de la sección 4, y pueden tratarlos además conforme a sus propias políticas. Consulta la <a href="https://www.facebook.com/privacy/policy/" target="_blank" rel="noopener noreferrer">política de privacidad de Meta</a> y la <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">política de privacidad de Google</a>. Si nos contactas por WhatsApp, ese servicio también trata tus mensajes conforme a sus condiciones.
                        </p>
                        <p>
                            Fuera de lo anterior, no transferimos tus datos a terceros sin tu consentimiento, salvo en los casos que permite la Ley Federal de Protección de Datos Personales en Posesión de los Particulares.
                        </p>
                    </article>

                    <article>
                        <h2>6. Derechos ARCO y revocación del consentimiento</h2>
                        <p>
                            Puedes acceder a tus datos, rectificarlos, cancelarlos u oponerte a su uso (derechos ARCO), así como revocar tu consentimiento. Envía tu solicitud al <strong>Área de Datos Personales</strong> en {emailLink} con:
                        </p>
                        <ul>
                            <li>Tu nombre y un domicilio u otro medio para enviarte la respuesta.</li>
                            <li>Documentos que acrediten tu identidad y, si alguien te representa, su identidad y representación.</li>
                            <li>El derecho que quieres ejercer, o el consentimiento que quieres revocar.</li>
                            <li>La descripción clara de los datos de que se trata (no es necesaria para el acceso).</li>
                            <li>Cualquier dato que ayude a localizar tu información, como el teléfono que usaste.</li>
                            <li>Si pides una rectificación, los cambios que quieres y los documentos que los respalden.</li>
                        </ul>
                        <p>
                            Te comunicaremos la respuesta en un máximo de 20 días hábiles desde que recibamos la solicitud. Si procede, la haremos efectiva dentro de los 15 días hábiles siguientes a esa respuesta. Cada plazo puede ampliarse una sola vez, por un periodo igual, cuando las circunstancias lo justifiquen. El acceso se entrega, una vez acreditada tu identidad, mediante copias o documentos electrónicos.
                        </p>
                        <p>
                            El trámite es gratuito. Solo podrían cobrarse los costos justificados de envío, reproducción o certificación, y los que permite la ley cuando la solicitud se repite dentro de un periodo de 12 meses. Si no procede, te explicaremos el motivo. Revocar tu consentimiento no tiene efectos retroactivos, y en algunos casos debemos conservar datos para cumplir una obligación legal o las que deriven de nuestra relación contigo.
                        </p>
                    </article>

                    <article>
                        <h2>7. Conservación y cambios a este aviso</h2>
                        <p>
                            Conservamos tus datos solo el tiempo necesario:
                        </p>
                        <ul>
                            <li><strong>Si solo cotizaste:</strong> mientras sirvan para atender y dar seguimiento a tu solicitud. Puedes pedirnos que los borremos antes, como explica la sección 6.</li>
                            <li><strong>Si compraste:</strong> los documentos de la venta se guardan 10 años, como pide el Código de Comercio.</li>
                            <li><strong>Promociones:</strong> dejamos de enviarlas en cuanto nos lo pidas, aunque debamos conservar los documentos de tu compra.</li>
                        </ul>
                        <p>
                            Los cambios a este aviso se publicarán en esta misma página, con su nueva fecha de actualización. Si un cambio requiere tu consentimiento, te lo pediremos.
                        </p>
                    </article>
                </section>
            </div>
        </div>
    );
}
