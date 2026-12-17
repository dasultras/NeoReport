import { users } from "./neoreport-realm.json";

const [api, credentials] = Bun.argv.slice(2);
if (!api || !credentials) throw new Error("Missing Alfresco API URL or credentials");

const headers = {
  authorization: `Basic ${btoa(credentials)}`,
  "content-type": "application/json",
};

await Promise.all(
  users.map(async ({ username: id, firstName, lastName, email }) => {
    const person = await fetch(`${api}/people/${id}`, { headers });
    if (person.ok) return;
    if (person.status !== 404) throw new Error(await person.text());

    const response = await fetch(`${api}/people`, {
      headers,
      method: "POST",
      body: JSON.stringify({ id, firstName, lastName, email, password: crypto.randomUUID() }),
    });
    if (response.status === 409 && (await fetch(`${api}/people/${id}`, { headers })).ok) return;
    if (!response.ok) throw new Error(await response.text());
  }),
);

const customer = "Example GmbH";
const relativePath = "NeoReport";
const root = `${api}/nodes/-root-`;
const folder = await fetch(`${root}?relativePath=${relativePath}/${encodeURIComponent(customer)}`, { headers });
if (!folder.ok && folder.status !== 404) throw new Error(await folder.text());

if (folder.status === 404) {
  const response = await fetch(`${root}/children`, {
    headers,
    method: "POST",
    body: JSON.stringify({
      name: customer,
      nodeType: "cm:folder",
      relativePath,
      aspectNames: ["nr:customerFolder"],
      properties: {
        "nr:customer": customer,
        "nr:customerNumber": "K-1001",
        "nr:costCenter": "1000",
      },
      permissions: {
        isInheritanceEnabled: false,
        locallySet: [
          { authorityId: "writer", name: "Collaborator", accessStatus: "ALLOWED" },
          { authorityId: "reader", name: "Consumer", accessStatus: "ALLOWED" },
        ],
      },
    }),
  });
  if (!response.ok) throw new Error(await response.text());
}
