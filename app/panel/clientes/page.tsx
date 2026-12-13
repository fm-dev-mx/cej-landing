import Link from "next/link";
import { panelSession } from "@/lib/commercial/queries";
import { count as plural, customerName, searchKey } from "@/lib/panel/text";
import styles from "../panel.module.scss";
export default async function Customers({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const params = await searchParams;
  const s = await panelSession();
  const page = Math.max(1, Math.trunc(Number(params.page) || 1));
  const q = (params.q ?? "").replace(/[^\p{L}\p{N}\s+\-]/gu, "").slice(0, 100);
  let query = s.db
    .from("customers")
    .select("*", { count: "exact" })
    .eq("company_id", s.company.id)
    .order("display_name")
    .order("id")
    .range((page - 1) * 20, page * 20 - 1);
  const key = searchKey(q);
  // A query of signs only has no name key: never send ilike.%% (every customer).
  if (key)
    query = query.or(
      `display_name_key.ilike.%${key}%,primary_phone_norm.ilike.%${q}%`,
    );
  else if (q.trim()) query = query.ilike("primary_phone_norm", `%${q.trim()}%`);
  const { data, count, error } = await query;
  if (error) throw new Error("read_failed");
  return (
    <>
      <h1>Clientes</h1>
      <Link href="/panel/clientes/nuevo">Nuevo cliente</Link>
      <form className={styles.filters}>
        <label>
          Nombre o teléfono
          <input name="q" defaultValue={q} />
        </label>
        <button>Buscar</button>
      </form>
      <p>
        {plural(count ?? 0, "cliente")} · página {page}
      </p>
      <ul className={styles.list}>
        {data?.map((c) => (
          <li key={c.id}>
            <Link href={`/panel/clientes/${c.id}`}>
              {customerName(c.display_name)}
            </Link>
            <p>{c.primary_phone_norm ?? "Sin teléfono conocido"}</p>
          </li>
        ))}
      </ul>
      <nav aria-label="Páginas de clientes">
        {page > 1 && (
          <Link href={`?q=${encodeURIComponent(q)}&page=${page - 1}`}>
            Anterior
          </Link>
        )}{" "}
        {page * 20 < (count ?? 0) && (
          <Link href={`?q=${encodeURIComponent(q)}&page=${page + 1}`}>
            Siguiente
          </Link>
        )}
      </nav>
    </>
  );
}
