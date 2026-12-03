/** Direct connectors by provider key. A provider listed here can be connected with an API key on Data → Connections. */
import { motive } from "./connectors/motive";
import { samsara } from "./connectors/samsara";
import type { Connector } from "./types";

export const CONNECTORS: Record<string, Connector> = { motive, samsara };
export const connectorFor = (providerKey: string): Connector | null => CONNECTORS[providerKey] ?? null;
