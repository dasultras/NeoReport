// INVARIANT: the target comes from the address bar, so a sign-in may only lead to pages below the app base
export function returnUrl(target: string | null, base: string): string {
  const home = new URL(base);
  const url = URL.parse(target ?? "", home);
  return url?.origin === home.origin && url.pathname.startsWith(home.pathname) ? url.href : home.href;
}
