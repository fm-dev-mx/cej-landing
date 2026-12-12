import styles from "./panel.module.scss";

/** Shown while a panel view reads its data; the tab bar stays usable meanwhile. */
export default function Loading() {
  return (
    <div role="status" aria-live="polite">
      <p className={styles.muted}>Cargando…</p>
      <div className={styles.skeleton} aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
