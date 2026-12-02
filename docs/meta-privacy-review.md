# Privacy notice and consent review against Meta's terms (T1636)

Reviewed on 2026-12-01 against `origin/main` (after PR 36, T1618). This is a technical comparison by an engineering agent. **It is not legal advice**: a lawyer should confirm the Mexican-law column and the final texts before publication. Nothing in this document changes a page, the Pixel or a form; the drafts below are for the owner (Paco) to approve.

Scope: the notice at `/aviso-de-privacidad`, the two consent checkboxes, and the tools that load on public pages (Meta Pixel, Google Analytics, Vercel Analytics). Server-side Conversions API is still OFF (`docs/meta-measurement.md`), but the review assumes it will be switched on for the rehearsal (T1423) and later.

## Sources

- [Meta Business Tools Terms](https://www.facebook.com/legal/terms/businesstools), Spanish version, "Fecha de entrada en vigencia: 3 de noviembre de 2025", read in full on 2026-12-01. The page prints no section numbers; the numbers below follow the page's own cross-references (1.a to 1.h, 2.a, 5.d). The cookies and device storage section is cited by title ("Disposiciones especiales ..."). The linked Data Processing Terms, Data Security Terms and the international transfer addendum were **not** read.
- The Terms never mention Mexico or the LFPDPPP. Generic clauses apply: rights and legal basis (1.e), sensitive data as defined by applicable law (1.h.iv), and "other international laws" (5.d: CEJ is controller, Meta Platforms, Inc. is processor for matching and measurement).
- Mexican law (high level only): Ley Federal de Protección de Datos Personales en Posesión de los Particulares (LFPDPPP), official text at <https://www.diputados.gob.mx/LeyesBiblio/>. **Not re-read in this review**: the law was replaced in March 2025 and the regulator changed, so the article numbers and the authority name must be confirmed by the lawyer before the notice cites them.

## Requirement table

State: **Meets**, **Partial**, **Fails**, **Not applicable**. Paths are relative to the repo root.

### Meta Business Tools Terms

| #   | Requirement                                                                                                                     | State                       | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | Rights, permissions and legal basis to share the data (1.e)                                                                     | **Partial**                 | The notice lists Meta as a recipient of Pixel data and "medir los resultados de nuestra publicidad" as a secondary purpose (`app/(marketing)/aviso-de-privacidad/page.tsx:58-59,80,93`). Nothing records a customer's permission for the server events: `privacy_accepted` is one checkbox for the whole notice (`lib/schemas.ts:80`, `app/actions/submitLead.ts:115-116`) and there is no marketing-permission column (`supabase/migrations/202611140001_recovered_core.sql:47-48`).                                                                                       |
| M2  | Clear, prominent notice on every page where the Pixel loads (Terms, cookies and device storage section)                         | **Fails**                   | The Pixel loads on two layouts: `app/(marketing)/layout.tsx:16` and `app/(app)/layout.tsx:19`. Only the marketing layout renders the footer with the notice link (`app/(marketing)/layout.tsx:23`, `components/layouts/Footer.tsx:53`). The calculator pages under `app/(app)` have no footer link; the notice is reachable there only from inside the quote and checkout modals (`components/Calculator/modals/LeadFormModal.tsx:203`, `components/Checkout/CheckoutModal.tsx:147`). On marketing pages the link is an ordinary footer link, not a notice about the Pixel. |
| M3  | The notice must say that pixels and similar technologies, Meta included, collect data for measurement and ad targeting/delivery | **Partial**                 | `page.tsx:80` describes the Pixel and says Meta may use its own cookies. It says "medir", not "segmentar y entregar anuncios", and it does not say that data is used to target ads.                                                                                                                                                                                                                                                                                                                                                                                         |
| M4  | The notice must explain how to opt out of ad targeting and where (examples: aboutads.info/choices)                              | **Fails**                   | `page.tsx:70` admits there is no opt-out control and points to browser settings and the ad preferences of Meta and Google, with no link. No link to aboutads.info/choices or any equivalent.                                                                                                                                                                                                                                                                                                                                                                                |
| M5  | Verifiable prior consent where the law requires it for cookies and device storage (the Terms' example is the EU)                | **Not decided**             | The Pixel and Google Analytics load `afterInteractive` with no consent step (`app/(marketing)/tracking.tsx:10-27`), only gated by `NODE_ENV` and the IDs (`tracking.tsx:7`). The Terms do not say whether Mexico requires it. LFPDPPP treats consent for non-sensitive data as implied once the notice is available, with a way to refuse secondary purposes; the lawyer must confirm that this covers third-party advertising cookies. Owner decision, see decision 3 below.                                                                                               |
| M6  | No data about children under 13 (1.h.i)                                                                                         | **Partial**                 | The forms capture only name and phone (`LeadFormModal.tsx:93-106`) for a business-to-business concrete sale. No age screen and the notice is silent. Low risk; the draft adds one sentence.                                                                                                                                                                                                                                                                                                                                                                                 |
| M7  | No health, financial or other sensitive data (1.h.iv); event names and criteria must not imply them                             | **Meets**                   | The notice says no sensitive data is requested (`page.tsx:43`). Events carry value, `MXN`, product and `content_category` only (`lib/pixel.ts:74-79,101-104`). Payments (collections) are recorded in the panel, never sent to Meta (`docs/meta-measurement.md:16`); the confirmed order's value is sent as `Purchase` (`lib/commercial/marketing.ts:95-97`), so the notice must disclose it.                                                                                                                                                                               |
| M8  | No unhashed contact data (1.a.i, 1.h.ii)                                                                                        | **Meets**                   | The Pixel init has no advanced matching (`tracking.tsx:26`) and the events carry no name or phone (`lib/pixel.ts:29-105`). The server hash is SHA-256 (`lib/commercial/marketing.ts:23`); `normalizePhone` has a known 10-digit assumption (`docs/meta-measurement.md:40`).                                                                                                                                                                                                                                                                                                 |
| M9  | Server events send hashed contact data that the notice describes                                                                | **Fails (when CAPI is on)** | `page.tsx:80` says "los eventos que programa el sitio no incluyen tu nombre ni tu teléfono". That is true for the Pixel only. A server `Lead` carries a hashed phone or email by design (`docs/meta-measurement.md:38`). The notice must be changed **before** any real event leaves the server, including the rehearsal if it uses real people's data.                                                                                                                                                                                                                     |
| M10 | A person may get a copy of the data Meta holds about them (1.d)                                                                 | **Meets**                   | Meta's own obligation; the notice points to Meta's privacy policy (`page.tsx:93`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| M11 | Pixel only on sites CEJ owns (cookies section)                                                                                  | **Meets**                   | Only `concretodejuarez.com` layouts mount it; the comment and layout split keep it out of the panel (`tracking.tsx:4-5`).                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| M12 | Notify Meta of claims about the data (1.f)                                                                                      | **Not applicable**          | Process duty, no site evidence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

### Mexican law, high level

| #   | Requirement                                                                                                            | State       | Evidence                                                                                                                                                                                                                                                                                                                         |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | Notice names the responsible party and address                                                                         | **Meets**   | `page.tsx:32` (the street and city are shown; the office colonia and postal code are still pending, `page.tsx:17-18`).                                                                                                                                                                                                           |
| L2  | Integral notice lists data, purposes, transfers, ARCO route and how to revoke                                          | **Meets**   | `page.tsx:36-119`.                                                                                                                                                                                                                                                                                                               |
| L3  | Primary and secondary purposes are separated, with a way to refuse the secondary ones that does not affect the service | **Partial** | Separation exists (`page.tsx:48-62`). The refusal route for promotions is an email (`page.tsx:69`). For measurement and advertising there is no mechanism, only the admission at `page.tsx:70`.                                                                                                                                  |
| L4  | Consent is given by a clear act when the notice is made available (the form)                                           | **Partial** | The checkbox links to the notice (`LeadFormModal.tsx:190-213`) and is required by the schema (`lib/schemas.ts:80`). `CheckoutModal.tsx:143` is an uncontrolled `required` checkbox and the payload hard-codes `privacy_accepted: true` (`CheckoutModal.tsx:72`); it still blocks submission, but the code does not read the box. |
| L5  | The notice is available before or when data is collected, and is simple to find                                        | **Partial** | See M2: missing on the calculator pages.                                                                                                                                                                                                                                                                                         |
| L6  | Transfers to third parties and to foreign processors are disclosed                                                     | **Partial** | Meta, Google, Cloudinary, Vercel and Supabase are named (`page.tsx:83,90,93`). Where each provider processes data (outside Mexico) is not said.                                                                                                                                                                                  |
| L7  | Changes to the notice are announced                                                                                    | **Meets**   | `page.tsx:127`.                                                                                                                                                                                                                                                                                                                  |

## What fails today

1. **M2, M4**: no notice or opt-out guidance on the calculator pages (`app/(app)`), no link to an industry opt-out page.
2. **M9**: the notice would be wrong the first time a server event with a hashed phone is sent.
3. **M1 and project policy**: no stored marketing permission, so no server event can be eligible (`customer_permission_missing`, `lib/commercial/marketing.ts:38`).
4. **M5, L3**: no way to refuse measurement and advertising cookies; whether prior consent is legally required is undecided.

Partial items to polish: M3 (say "segmentar y entregar anuncios"), M6, L4 (Checkout box), L6.

## Decisions for the owner

1. **Approve the notice changes** in the first draft below (they touch `page.tsx` sections 2, 3 and 4, in a separate task).
2. **Approve the marketing-permission text** (second draft). It is separate from `privacy_accepted` and optional: refusing it must not block the quote.
3. **Prior consent for the Pixel**: choose between (a) keep today's model (notice plus opt-out guidance, no banner) after a lawyer confirms it, or (b) load the Pixel only after the visitor accepts a short banner. (b) is safer for Meta and costs measurement volume.
4. **Rehearsal (T1423)**: use only test data or people who gave the permission in the second draft; do not run it on real customers' phones until the notice (draft 1) is live.

Follow-up development, none of it done here: show the notice link on `app/(app)` pages; add the permission checkbox and a stored permission column and timestamp; bind the Checkout checkbox to state; update `page.tsx` with the approved text.

## Draft 1: notice changes (Spanish, for approval)

Add a secondary purpose to section 2, replace the "Medición y publicidad" bullet of section 3 and the "Meta Pixel" bullet of section 4, and add one sentence each to sections 1 and 5. `{nombre}` is `BUSINESS_INFO.name` (from `NEXT_PUBLIC_BRAND_NAME`), never a hard-coded string. Update the «Última actualización» date when the text is published.

Second review against the code (2026-12-01) changed the first version:

- It now discloses the order value: `Purchase` carries it (`lib/commercial/marketing.ts:95-97`).
- It now lists the IP, browser, page and Meta cookies that server events send (`marketing.ts:81-94`).
- It now covers sales by phone, chat or in person (`marketing.ts:13-14`).
- It names the email only "if given", because the forms collect none.
- It drops the claim that Google shows ads, because only Google Analytics is installed (`app/(marketing)/tracking.tsx`).
- It names the ad settings correctly.
- It replaces «cifrado» with an irreversible code, because a hash is not encryption.

**Sección 2, nueva finalidad secundaria:**

> Mostrarte anuncios de {nombre} en Facebook e Instagram, incluidos anuncios basados en tus visitas a este sitio.

**Sección 3, viñeta «Medición y publicidad»:**

> **Medición y publicidad:** usamos Meta Pixel y Google Analytics para medir nuestras visitas, y Meta puede usar esos datos para mostrarte anuncios de {nombre}. Este sitio no tiene un botón para apagarlas, pero puedes limitar los anuncios en tus [Preferencias de anuncios de Meta](https://www.facebook.com/adpreferences) y en [Mi Centro de anuncios de Google](https://myadcenter.google.com), bloquear o borrar las cookies desde tu navegador o usar un bloqueador de rastreo. Si quieres que dejemos de enviar tus datos a Meta, escribe a {correo} y lo haremos en el plazo de la sección 6.

**Sección 4, viñeta «Meta Pixel»:**

> **Meta Pixel y API de Conversiones de Meta:** desde tu navegador enviamos a Meta las páginas que visitas, los clics para contactarnos por WhatsApp o teléfono y el envío de una solicitud (con el importe estimado, el producto o tipo de solicitud y un identificador del evento). Meta puede usar sus propias cookies y recibir tu dirección IP y los datos de tu navegador, y usa esta información para medir resultados y para dirigir y entregar anuncios.
>
> Si nos das tu permiso para publicidad, cuando haces una solicitud o confirmas un pedido (en el sitio, por teléfono, por WhatsApp o en persona) también enviamos a Meta desde nuestros servidores:
>
> - tu teléfono, y tu correo si nos lo diste, convertidos en un código que no se puede revertir (hash);
> - el importe del pedido;
> - si fue en el sitio: la página, tu dirección IP y tu navegador;
> - las cookies de Meta de tu navegador, si las hay.
>
> Así Meta puede medir los resultados de nuestros anuncios. Nunca enviamos datos de salud, datos de menores de edad ni datos de tarjetas o cuentas bancarias.

**Sección 1, al final de «No solicitamos datos personales sensibles»:**

> Este sitio no está dirigido a menores de edad y no recabamos conscientemente datos de ellos.

**Sección 5, tras la mención de proveedores:**

> Algunos de estos proveedores tratan datos fuera de México.

**En las páginas de la calculadora:** un enlace visible «Aviso de privacidad y cookies» al pie de cada pantalla que cargue el Pixel.

## Draft 2: marketing permission (Spanish, for approval)

A second, unchecked checkbox in the quote and order forms, **separate** from the privacy checkbox, never required to send the request, stored with its own timestamp:

> ☐ Acepto que {nombre} comparta mi teléfono o correo con Meta, en un código que no se puede revertir, para medir sus anuncios y mostrarme publicidad en Facebook e Instagram. Es opcional y puedo retirarlo cuando quiera escribiendo a {correo}. [Aviso de privacidad](/aviso-de-privacidad)

Rules for implementation, not for this task: the box starts unchecked; the stored value is a boolean plus time; no server event is eligible without it (already enforced by `lib/commercial/marketing.ts:38`); withdrawing it moves any pending event out of `ready`.

## Limits of this review

The linked Meta data processing and transfer terms, Google's terms and the current LFPDPPP text were not read. Deployment settings were not read, so whether the Pixel and Google Analytics are active in production is not known (`docs/meta-measurement.md:7`). The legal sufficiency of any text here is for a lawyer to confirm.
