/**
 * Named printers: one server can hold several printers and each tool call
 * picks one with the `printer` argument.
 *
 * The list comes from the PRINTERS_JSON environment variable, a JSON array of
 * objects with `name`, `host`, `serial`, `token` and optionally `type`
 * (default "bambu"). Tokens stay in memory: nothing here logs or returns them.
 */

export interface NamedPrinter {
  name: string;
  host: string;
  serial: string;
  token: string;
  type: string;
}

export type PrinterRegistry = ReadonlyMap<string, NamedPrinter>;

export function loadPrinterRegistry(raw: string | undefined): PrinterRegistry {
  const registry = new Map<string, NamedPrinter>();
  if (!raw || !raw.trim()) {
    return registry;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // The message must not quote the input: it holds tokens.
    throw new Error("PRINTERS_JSON is not valid JSON.");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("PRINTERS_JSON must be a JSON array of printers.");
  }
  parsed.forEach((entry, index) => {
    const item = (entry ?? {}) as Record<string, unknown>;
    const text = (key: string) => (typeof item[key] === "string" ? (item[key] as string).trim() : "");
    const name = text("name");
    if (!name) {
      throw new Error(`PRINTERS_JSON entry ${index + 1} has no name.`);
    }
    if (registry.has(name)) {
      throw new Error(`PRINTERS_JSON names "${name}" twice.`);
    }
    const printer: NamedPrinter = {
      name,
      host: text("host"),
      serial: text("serial"),
      token: text("token"),
      type: (text("type") || "bambu").toLowerCase(),
    };
    for (const key of ["host", "serial", "token"] as const) {
      if (!printer[key]) {
        throw new Error(`PRINTERS_JSON printer "${name}" has no ${key}.`);
      }
    }
    registry.set(name, printer);
  });
  return registry;
}

/**
 * Picks the printer a call names. With one printer configured, a call that
 * names none gets it. With several, naming one is required, so a call never
 * reaches a printer by default.
 */
export function resolvePrinter(registry: PrinterRegistry, requested: unknown): NamedPrinter | undefined {
  if (registry.size === 0) {
    if (requested !== undefined && requested !== null && requested !== "") {
      throw new Error("No named printers are configured (PRINTERS_JSON is unset).");
    }
    return undefined;
  }
  const names = [...registry.keys()].join(", ");
  if (requested === undefined || requested === null || requested === "") {
    if (registry.size === 1) {
      return registry.values().next().value;
    }
    throw new Error(`Name the printer with the "printer" argument. Configured printers: ${names}.`);
  }
  const printer = registry.get(String(requested));
  if (!printer) {
    throw new Error(`Unknown printer "${String(requested)}". Configured printers: ${names}.`);
  }
  return printer;
}
