import { test, expect, type Locator, type Page } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  test.skip(
    process.env.CEJ_LOCAL_INTEGRATION !== "1",
    "Requires isolated loopback stack via pnpm test:browser",
  );
  await page.goto("/login");
  await page.getByLabel("Correo").fill("owner-b@cej.invalid");
  await page.getByLabel("Contraseña").fill(process.env.CEJ_TEST_PASSWORD!);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/panel$/);
});
const noOverflow = (page: Page) =>
  page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );

// Opens the bottom tab bar's "Nuevo" and creates a customer with one obra inline.
async function newCustomerWithObra(page: Page, token: number) {
  await page.getByRole("link", { name: "Nuevo", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Nuevo" }),
  ).toBeVisible();
  await page.getByText("Cliente u obra nuevos", { exact: true }).click();
  await page.getByLabel("Nombre del nuevo cliente").fill(`Álamo ${token}`);
  await page.getByRole("button", { name: "Crear y elegir cliente" }).click();
  await expect(
    page.getByRole("combobox", { name: "Cliente", exact: true }),
  ).not.toHaveValue("");
  await page.getByLabel("Nombre de la nueva obra").fill(`Torre ${token}`);
  await page
    .getByLabel("Dirección de la nueva obra")
    .fill("Avenida sintética 100");
  await page.getByRole("button", { name: "Crear y elegir obra" }).click();
  await expect(
    page.getByRole("button", { name: `Torre ${token}` }),
  ).toHaveAttribute("aria-pressed", "true");
}

test("bottom tabs reach every section and mark the current one", async ({
  page,
}) => {
  const tabs = page.getByRole("navigation", { name: "Panel CEJ" });
  for (const [name, url] of [
    ["Pedidos", /\/panel\/pedidos$/],
    ["Agenda", /\/panel\/agenda/],
    ["Más", /\/panel\/mas$/],
    ["Hoy", /\/panel$/],
  ] as const) {
    // Keyboard, not a click: under `next dev` its tools button covers the «Hoy» tab.
    await tabs.getByRole("link", { name, exact: true }).press("Enter");
    await expect(page).toHaveURL(url);
    await expect(tabs.getByRole("link", { name, exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
  await tabs.getByRole("link", { name: "Más", exact: true }).press("Enter");
  for (const name of ["Clientes", "Cotizaciones", "Configuración"])
    await expect(
      page
        .getByRole("main")
        .getByRole("link", { name: new RegExp(`^${name}`) }),
    ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Salir de este dispositivo" }),
  ).toBeVisible();
});

test("generic quote shows the ticket, sends by WhatsApp on a PC and downloads the PDF", async ({
  page,
}) => {
  const advertising: string[] = [];
  page.on("request", (r) => {
    if (/facebook\.net|facebook\.com\/tr/.test(r.url()))
      advertising.push(r.url());
  });
  await page.getByRole("link", { name: "Nuevo", exact: true }).click();
  await page.getByLabel("Volumen solicitado (m³)").fill("14");
  await page.getByRole("button", { name: "f’c 250 kg/cm²" }).click();
  await page.getByRole("button", { name: "Bombeado" }).click();
  await expect(page.getByText("14 m³", { exact: true })).toBeVisible();
  await page.getByText(/^Fibra, zona, descuento/).click();
  await page.getByLabel(/^Cargo por regreso del camión/).fill("1500");
  await expect(page.getByText(/\$1,500\.00 por camión/)).toBeVisible();
  await page
    .getByRole("button", { name: "Ver cotización", exact: true })
    .click();
  await expect(page).toHaveURL(/\/panel\/cotizaciones\/[0-9a-f-]+$/, {
    timeout: 15000,
  });
  await expect(
    page.getByRole("heading", { name: "Cotización lista" }),
  ).toBeVisible();
  const ticket = page.getByRole("article", { name: /^Cotización C-/ });
  await expect(
    ticket.getByText("COTIZACIÓN GENÉRICA", { exact: true }),
  ).toBeVisible();
  await expect(
    ticket.getByText("Bombeado", { exact: false }).first(),
  ).toBeVisible();
  await ticket.getByText(/^Condiciones y pendientes/).click();
  await expect(
    ticket.getByText(/^Cargo por regreso del camión: \$1,500\.00/),
  ).toBeVisible();
  const url = page.url();
  await page.reload();
  await expect(page).toHaveURL(url);

  // No third-party page opens and nothing is sent: window.open and the clipboard are stubbed.
  await page.evaluate(() => {
    window.open = (u) => {
      document.documentElement.dataset.openedChat = String(u);
      return null;
    };
    Object.defineProperty(navigator, "clipboard", {
      value: { write: async () => undefined, writeText: async () => undefined },
    });
  });
  await page.getByRole("button", { name: /^Enviar por WhatsApp/ }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Imagen copiada" }),
  ).toBeVisible({
    timeout: 15000,
  });
  expect(
    await page.evaluate(() => document.documentElement.dataset.openedChat),
  ).toBe("https://wa.me/");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: /PDF/ }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  expect(advertising).toEqual([]);
  expect(await noOverflow(page)).toBe(true);
  await page.screenshot({
    path: "docs/evidence/quote-mobile.png",
    fullPage: true,
  });
});

test("formal quote preselects the obra chip of the new customer", async ({
  page,
}) => {
  const token = Date.now();
  await newCustomerWithObra(page, token);
  await page.getByLabel("Volumen solicitado (m³)").fill("15");
  await page
    .getByRole("button", { name: "Ver cotización", exact: true })
    .click();
  await expect(page).toHaveURL(/\/panel\/cotizaciones\/[0-9a-f-]+$/, {
    timeout: 15000,
  });
  const ticket = page.getByRole("article", { name: /^Cotización C-/ });
  await expect(
    ticket.getByText(`Torre ${token}`, { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: `Enviar por WhatsApp a Álamo ${token}` }),
  ).toBeVisible();
});

test("measures fill the volume and a pedido without customer is stopped at the field", async ({
  page,
}) => {
  await page.getByRole("link", { name: "Nuevo", exact: true }).click();
  await page.getByText("Calcular por medidas", { exact: true }).click();
  await page.getByLabel("Largo (m)").fill("10");
  await page.getByLabel("Ancho (m)").fill("5");
  await page.getByLabel("Espesor (cm)").fill("10");
  await page.getByRole("button", { name: "Usar estas medidas" }).click();
  await expect(page.getByLabel("Volumen solicitado (m³)")).not.toHaveValue("");
  await page.getByRole("button", { name: "Pedido", exact: true }).click();
  await page
    .getByRole("button", { name: "Guardar pedido", exact: true })
    .click();
  await expect(page.getByText("Elige el cliente del pedido.")).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Cliente", exact: true }),
  ).toBeFocused();
});

test("direct order: obra address, confirm, reschedule with reason, and Enter opens the only match", async ({
  page,
}) => {
  const token = Date.now();
  await newCustomerWithObra(page, token);
  await page.getByRole("button", { name: "Pedido", exact: true }).click();
  await expect(page.getByLabel("Dirección de entrega")).toHaveValue(
    "Avenida sintética 100",
  );
  // The rehearsal's 9 → 6 m³ case: type the volume and press Enter at once.
  await page.getByLabel("Volumen solicitado (m³)").focus();
  await page.keyboard.type("9");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/panel\/pedidos\/[0-9a-f-]+$/, {
    timeout: 15000,
  });
  const facts = page.getByRole("definition");
  await expect(facts.filter({ hasText: "9 m³" })).toBeVisible();
  await expect(
    page.getByText(`Torre ${token} · Avenida sintética 100`),
  ).toBeVisible();
  const folio = await page.getByRole("heading", { level: 1 }).innerText();

  const sale = page.getByRole("region", { name: "Confirmar venta" });
  await sale
    .getByLabel("El cliente aceptó esta oferta y el equipo confirma el pedido")
    .check();
  await sale
    .getByLabel("Fecha de aceptación (hora de tu dispositivo)")
    .fill("2026-11-13T12:00");
  await sale.getByRole("button", { name: "Confirmar venta" }).click();
  await expect(
    page.getByText("Confirmado", { exact: true }).first(),
  ).toBeVisible();

  await page.getByRole("link", { name: "Programar entrega" }).click();
  await expect(page).toHaveURL(/\/reprogramar/);
  await page.getByRole("button", { name: "Mañana", exact: true }).click();
  await page.getByLabel("Hora").fill("10:00");
  await expect(page.getByLabel("Termina")).toHaveText("11:00");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  const conflict = page.getByLabel(
    "Revisé los pedidos coincidentes y confirmo el cruce",
  );
  const saved = page.getByText("Entrega programada y guardada.");
  await expect(conflict.or(saved)).toBeVisible({ timeout: 15000 });
  if (await conflict.isVisible()) {
    await conflict.check();
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
  }
  await expect(saved).toBeVisible();

  // Rescheduling asks for a reason, shown next to the chips and focused.
  await page.getByRole("link", { name: "Reprogramar entrega" }).click();
  await page.getByRole("button", { name: "Hoy", exact: true }).click();
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Elige el motivo del cambio." }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cliente lo pidió" }),
  ).toBeFocused();

  await page.goto("/panel/pedidos");
  await page
    .getByLabel("Buscar por folio actual/anterior, cliente o teléfono")
    .fill(folio);
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: folio }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Volver a los pedidos y filtros" })
    .click();
  await expect(
    page.getByLabel("Buscar por folio actual/anterior, cliente o teléfono"),
  ).toHaveValue(folio);
  expect(await noOverflow(page)).toBe(true);
  await page.screenshot({
    path: "docs/evidence/orders-mobile.png",
    fullPage: true,
  });
});

test("public calculator and compatibility routes remain available", async ({
  page,
}) => {
  await page.goto("/dashboard/orders");
  await expect(page).toHaveURL(/\/panel\/pedidos$/);
  await page.goto("/");
  await expect(page.getByRole("main")).toBeVisible();
  await page.goto("/cotizador");
  await expect(page.getByRole("main")).toBeVisible();
  await page.getByText("Sí", { exact: true }).click();
  await page.getByLabel("Volumen (m³)", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Siguiente", exact: true }).click();
  await page.getByLabel("Producto y especificación").selectOption("250");
  await page.getByRole("button", { name: "Ver Cotización Final" }).click();
  await expect(
    page.getByText("Cotización Lista", { exact: false }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Agregar al Pedido/ }).click();
  await page
    .getByRole("button", { name: "Finalizar Pedido por WhatsApp" })
    .click();
  // Prepare the existing WhatsApp handoff without opening a third-party page or sending a message.
  await page.evaluate(() => {
    window.open = (url) => {
      document.documentElement.dataset.preparedWhatsApp = String(url);
      return null;
    };
  });
  await page
    .getByLabel("Nombre", { exact: true })
    .fill("Cliente público sintético");
  await page.getByLabel("Teléfono", { exact: true }).fill("6561234567");
  await page
    .getByRole("checkbox", { name: "Acepto el aviso de privacidad" })
    .check();
  await page
    .getByRole("button", { name: "Enviar Pedido", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.preparedWhatsApp),
    )
    .toMatch(/^https:\/\/wa\.me\//);
});

test("call views keep the decision and the main action in the first 736 px at 360×800", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const check = async (route: string, main: Locator) => {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    const box = await main.boundingBox();
    expect(box, `main action on ${route}`).not.toBeNull();
    expect(box!.y + box!.height, `main action on ${route}`).toBeLessThanOrEqual(
      736,
    );
    expect(await noOverflow(page), `overflow on ${route}`).toBe(true);
  };
  await check("/panel", page.getByRole("heading", { name: /^Recordatorios/ }));
  await check(
    "/panel/pedidos",
    page.getByRole("button", { name: "Buscar", exact: true }),
  );
  await check(
    "/panel/cotizar",
    page.getByRole("button", { name: "Ver cotización" }),
  );
  await check(
    "/panel/agenda",
    page.getByRole("link", { name: "Semana", exact: true }),
  );
  await page.goto("/panel/pedidos");
  const order = await page
    .locator('a[href^="/panel/pedidos/"]')
    .first()
    .getAttribute("href");
  await check(order!, page.getByRole("heading", { level: 1 }));
  await check(
    `${order!.split("?")[0]}/reprogramar`,
    page.getByRole("button", { name: "Guardar", exact: true }),
  );
  await page.goto("/panel/cotizaciones");
  const quote = await page
    .locator('a[href^="/panel/cotizaciones/"]')
    .first()
    .getAttribute("href");
  await check(
    quote!,
    page.getByRole("button", { name: /^Enviar por WhatsApp/ }),
  );
});

test("panel controls are at least 44px tall at 360px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const routes = [
    "/panel",
    "/panel/pedidos",
    "/panel/cotizar",
    "/panel/clientes",
    "/panel/clientes/nuevo",
    "/panel/agenda",
    "/panel/cotizaciones",
    "/panel/mas",
    "/panel/configuracion",
    "/panel/configuracion/usuarios",
    "/panel/configuracion/importaciones",
  ];
  for (const route of routes) {
    await page.goto(route);
    const small = await page
      .locator(
        "a:visible, button:visible, summary:visible, input:visible, select:visible, textarea:visible",
      )
      .evaluateAll((els) =>
        els
          // The Next.js dev tools button only exists under `next dev`.
          .filter(
            (el) =>
              (el.getRootNode() as ShadowRoot).host?.tagName !==
              "NEXTJS-PORTAL",
          )
          .filter((el) => (el as HTMLInputElement).type !== "hidden")
          .map((el) => ({
            text: (el.textContent || el.getAttribute("name") || "")
              .trim()
              .slice(0, 40),
            height: el.getBoundingClientRect().height,
          }))
          .filter((e) => e.height < 43.5),
      );
    expect(small, `small tap targets on ${route}`).toEqual([]);
  }
});

test("configuration shows a no-permission page to a viewer", async ({
  page,
}) => {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByLabel("Correo").fill("viewer-a@cej.invalid");
  await page.getByLabel("Contraseña").fill(process.env.CEJ_TEST_PASSWORD!);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).toHaveURL(/\/panel$/);
  await page.goto("/panel/configuracion");
  await expect(
    page.getByRole("heading", { name: "No tienes permiso" }),
  ).toBeVisible();
});
