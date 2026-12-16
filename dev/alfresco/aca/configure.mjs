import { writeFileSync } from "node:fs";
import config from "./app/src/app.config.json" with { type: "json" };

config.authType = "OAUTH";
config.oauth2.host = "${OAUTH_HOST}";
config.oauth2.clientId = "${OAUTH_CLIENT_ID}";
config.oauth2.scope = "openid profile email";
config.neoReportUrl = "${NEOREPORT_URL}";
config.locale = "de";
config.dateValues.defaultLocale = "de";

const groups = config["content-metadata"].presets.custom;
groups.find((group) => group.includeAll).exclude.push("nr:managed", "nr:customerFolder");
groups.push({
  title: "Rechnung",
  items: [{ aspect: "nr:managed", properties: ["nr:invoiceNumber", "nr:invoiceDate"] }],
});
writeFileSync("app.config.json.template", JSON.stringify(config));

const create = {
  icon: "note_add",
  title: "Mit NeoReport erstellen",
  order: 150,
  actions: { click: "NEOREPORT_CREATE" },
  rules: { visible: ["app.navigation.folder.canCreate"] },
};
const selection = ["neoreport.available", "!app.navigation.isTrashcan", "!app.selection.isNodeLink"];
const folder = {
  ...create,
  actions: { click: "NEOREPORT_OPEN" },
  rules: { visible: [...selection, "app.selection.folder"] },
};
const edit = {
  icon: "edit_document",
  title: "In NeoReport bearbeiten",
  order: 150,
  actions: folder.actions,
  rules: { visible: [...selection, "app.selection.file", "!app.selection.isLockedOrWorkingCopy"] },
};

const plugin = {
  $id: "neoreport",
  $name: "NeoReport",
  $version: "1.0.0",
  features: {
    create: [{ id: "neoreport.create", ...create }],
    toolbar: [
      { id: "app.toolbar.create", children: [{ id: "neoreport.new", ...create }] },
      { id: "neoreport.toolbar.folder", ...folder },
      { id: "neoreport.toolbar.edit", ...edit },
    ],
    contextMenu: [
      { id: "neoreport.context.folder", ...folder },
      { id: "neoreport.context.edit", ...edit },
    ],
    viewer: { toolbarActions: [{ id: "neoreport.viewer.edit", ...edit }] },
  },
};
writeFileSync("neoreport.plugin.json", JSON.stringify(plugin));
