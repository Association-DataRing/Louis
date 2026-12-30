import { lookup } from "node:dns";
import type { LookupFunction } from "node:net";
import { Agent, buildConnector, fetch as undiciFetch } from "undici";
import { assertSafeUrl } from "@/lib/net-guard";

function assertSafeHost(host: string): void {
  assertSafeUrl(`http://${host.includes(":") ? `[${host}]` : host}`);
}

/** Résolution DNS qui refuse toute adresse interdite par la garde SSRF. */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    try {
      for (const a of addresses) assertSafeHost(a.address);
    } catch (blocked) {
      return callback(blocked as Error, "", 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

const connect = buildConnector({ lookup: guardedLookup });

const dispatcher = new Agent({
  connect(options, callback) {
    // Une adresse IP écrite telle quelle ne passe pas par la résolution.
    try {
      assertSafeHost(options.hostname.replace(/^\[|\]$/g, ""));
    } catch (blocked) {
      return callback(blocked as Error, null);
    }
    connect(options, callback);
  },
});

/**
 * `fetch` pour les adresses saisies par un utilisateur (fournisseur, serveur
 * MCP). assertSafeUrl ne lit que le nom écrit dans l'URL. Ici le contrôle porte
 * sur l'adresse jointe, à chaque connexion : un domaine qui pointe vers une
 * adresse interdite est refusé, une redirection aussi.
 */
export const guardedFetch = ((input: string | URL, init?: object) =>
  undiciFetch(input, { ...init, dispatcher })) as unknown as typeof fetch;
