export function onRequest({ request }) {
  const incoming = new URL(request.url);
  const target = new URL("https://musal-component2.onrender.com");
  target.pathname = incoming.pathname;
  target.search = incoming.search;

  const forwarded = new Request(target, request);
  forwarded.headers.delete("Host");
  return fetch(forwarded, { cache: "no-store", redirect: "manual" });
}
