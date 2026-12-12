import { describe, expect, it } from "vitest";
import {
  agree,
  count,
  customerName,
  searchKey,
  UNNAMED_CUSTOMER,
} from "./text";

describe("panel text helpers", () => {
  it("pluralizes counts", () => {
    expect(count(0, "pedido")).toBe("0 pedidos");
    expect(count(1, "pedido")).toBe("1 pedido");
    expect(count(2, "pedido")).toBe("2 pedidos");
    expect(count(1, "solicitud", "solicitudes")).toBe("1 solicitud");
    expect(count(3, "solicitud", "solicitudes")).toBe("3 solicitudes");
  });

  it("agrees the verb with the count", () => {
    expect(agree(1, "coincide", "coinciden")).toBe("coincide");
    expect(agree(0, "coincide", "coinciden")).toBe("coinciden");
    expect(agree(5, "coincide", "coinciden")).toBe("coinciden");
  });

  it("names customers without a name", () => {
    expect(customerName("Constructora Norte")).toBe("Constructora Norte");
    expect(customerName(null)).toBe(UNNAMED_CUSTOMER);
    expect(customerName("   ")).toBe(UNNAMED_CUSTOMER);
    expect(customerName(undefined)).toBe("Cliente sin nombre");
  });
  it("builds an accent-free search key like the database", () => {
    expect(searchKey("  ÁLAMO   Ñandú ")).toBe("alamo nandu");
    expect(searchKey("Torre, (Álamo).")).toBe("torre alamo");
    expect(searchKey()).toBe("");
  });
});
