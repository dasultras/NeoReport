export const paperlessUrl = "http://127.0.0.1:8000";
export const paperlessCredentials = { username: "neoreport", password: "neoreport" };

export async function paperlessToken(): Promise<string> {
  const response = await fetch(`${paperlessUrl}/api/token/`, {
    method: "POST",
    body: new URLSearchParams(paperlessCredentials),
  });
  if (!response.ok) throw new Error(`Paperless-ngx token request failed with ${response.status}`);
  const { token } = (await response.json()) as { token: string };
  return token;
}

if (import.meta.main) console.log(await paperlessToken());
