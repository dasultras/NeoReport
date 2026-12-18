import type { auditActions, auditChannels } from "@neoreport/shared/db/schema";

export const adminBatchStatuses = ["laufend", "fehlgeschlagen", "abgebrochen", "abgeschlossen"] as const;

export const auditActionLabels = {
  login: "Anmeldung",
  "oidc.stage": "Anbieterwechsel vorbereitet",
  "oidc.switch": "Anbieter gewechselt",
  "oidc.link": "OIDC-Konto verknüpft",
  "oidc.cancel": "Anbieterwechsel abgebrochen",
  "oidc.recovery.issue": "Notfallzugang angefordert",
  "oidc.recovery.redeem": "Notfallzugang eingelöst",
  "template.submit": "Vorlagen zur Prüfung eingereicht",
  "template.publish": "Vorlagen veröffentlicht",
  "template.discard": "Vorlagenprüfung verworfen",
  "template.preview": "Vorschau geöffnet",
  "template.access": "Vorlagenzugriff geprüft",
  "role.save": "Rolle gespeichert",
  "role.assign": "Rollen zugewiesen",
  "role.remove": "Rolle gelöscht",
  render: "Dokument erzeugt",
  "dms.store": "Dokument abgelegt",
  "dms.version": "Neue Version abgelegt",
  "batch.create": "Auftrag erstellt",
  "batch.retry": "Auftrag erneut eingereiht",
  "batch.cancel": "Auftrag abgebrochen",
  "group.create": "Gruppe angelegt",
  "group.rename": "Gruppe umbenannt",
  "group.member.add": "Mitglied hinzugefügt",
  "group.member.remove": "Mitglied entfernt",
  "group.mapping.add": "Externe Gruppe zugeordnet",
  "group.dms": "DMS-Gruppenzuordnung geändert",
  "dms.link.auto": "DMS-Identität automatisch verknüpft",
  "dms.link.confirm": "DMS-Verknüpfung bestätigt",
  "dms.link.admin": "DMS-Identität zugeordnet",
  "dms.login": "DMS-Anmeldung geändert",
  "group.mapping.remove": "Externe Zuordnung entfernt",
  "access.submit": "Freigaben zur Prüfung eingereicht",
  "access.publish": "Freigaben veröffentlicht",
  "access.discard": "Entwurf verworfen",
  "repo.sync": "Vorlagen synchronisiert",
  "api-key.create": "API-Schlüssel erstellt",
  "api-key.revoke": "API-Schlüssel widerrufen",
  "mcp.authorize": "MCP-Zugriff erteilt",
  "mcp.revoke": "MCP-Zugriff entzogen",
  "mcp.branch": "MCP-Branch geändert",
  "develop.extensions": "d.velop-Kontextaktionen registriert",
} satisfies Record<(typeof auditActions)[number], string>;

export const auditChannelLabels = {
  browser: "Browser",
  develop: "d.velop",
  api: "API",
  mcp: "MCP",
  webhook: "Webhook",
  system: "System",
} satisfies Record<(typeof auditChannels)[number], string>;

export const auditPeriods = [
  { id: "heute", label: "Heute", days: 0 },
  { id: "7-tage", label: "7 Tage", days: 6 },
  { id: "30-tage", label: "30 Tage", days: 29 },
  { id: "alle", label: "Gesamter Zeitraum", days: undefined },
] as const;

export const auditPageSize = 10;

export function auditSince(period: (typeof auditPeriods)[number]["id"] | undefined): string | undefined {
  const days = auditPeriods.find((item) => item.id === (period ?? "heute"))?.days;
  if (days === undefined) return undefined;
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - days);
  return date.toISOString();
}
