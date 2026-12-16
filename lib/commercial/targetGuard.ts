// Who may point a script at a database. No imports, so plain Node can load this file as it is.

export type Target = { host: string; local: boolean };
/** Only a loopback address counts as local; everything else needs the owner. */
export function targetOf(host: string): Target {
  const name = host.toLowerCase().replace(/^\[|\]$/g, "");
  return {
    host: name,
    local: name === "127.0.0.1" || name === "localhost" || name === "::1",
  };
}
/** Why a write to `target` must not start, or undefined when it may (after the typed phrase, if remote). */
export function refusal(
  target: Target,
  given: { productionHost?: string; interactive: boolean; agent: boolean },
): string | undefined {
  if (target.local)
    return given.productionHost
      ? "--production-host no aplica a un destino local."
      : undefined;
  if (given.agent)
    return `El destino ${target.host} no es local y esta terminal es de un agente: solo el dueño lo ejecuta, en su propia PowerShell.`;
  if (targetOf(given.productionHost ?? "").host !== target.host)
    return `El destino ${target.host} no es local. Solo el dueño puede autorizarlo, con --production-host=${target.host}.`;
  if (!given.interactive)
    return "Un destino no local exige que el dueño escriba la confirmación en una terminal interactiva.";
  return undefined;
}
