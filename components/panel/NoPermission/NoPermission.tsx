import Link from "next/link";

export default function NoPermission() {
  return (
    <section>
      <h1>No tienes permiso</h1>
      <p role="status">
        Tu rol no alcanza para ver esta pantalla de Configuración. Si la
        necesitas, pídele al propietario que revise tu rol.
      </p>
      <Link href="/panel">Volver al seguimiento</Link>
    </section>
  );
}
