/** Spanish count with the right noun number: `count(1, "pedido")` → «1 pedido». */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Verb agreeing with a count: «coincide» for 1, «coinciden» otherwise. */
export function agree(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export const UNNAMED_CUSTOMER = "Cliente sin nombre";

/** A customer is never shown as an id or as an empty link. */
export function customerName(name: string | null | undefined): string {
  const clean = name?.trim();
  return clean ? clean : UNNAMED_CUSTOMER;
}
