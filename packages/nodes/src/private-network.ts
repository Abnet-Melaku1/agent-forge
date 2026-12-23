import { lookup } from "node:dns";
import { BlockList, isIP, isIPv6, type LookupFunction } from "node:net";
import { Agent, buildConnector } from "undici";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
] as const) {
  blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["::", 127],
  // Translated and tunnelled IPv4, which could carry a private address.
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["2002::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(network, prefix, "ipv6");
}

/** Whether an IP address is loopback, private, link-local or otherwise not public. */
export const isPrivateAddress = (address: string): boolean =>
  blocked.check(address, isIPv6(address) ? "ipv6" : "ipv4");

export class PrivateAddressError extends Error {
  override name = "PrivateAddressError";

  constructor(host: string) {
    super(`"${host}" is on a private network, which the http tool cannot reach`);
  }
}

/**
 * An HTTP agent that only connects to public addresses. It checks the resolved address of every
 * connection, so neither redirects nor DNS tricks get around it.
 */
export function createPublicOnlyAgent(allowedPrivateHosts: Iterable<string>): Agent {
  const allowed = new Set(allowedPrivateHosts);

  const publicLookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) {
        callback(error, []);
      } else if (addresses.some(({ address }) => isPrivateAddress(address))) {
        callback(new PrivateAddressError(hostname), []);
      } else if (options.all) {
        callback(null, addresses);
      } else {
        const [first] = addresses;
        callback(null, first?.address ?? "", first?.family);
      }
    });
  };

  const connectAnywhere = buildConnector({});
  const connectPublic = buildConnector({ lookup: publicLookup });
  return new Agent({
    connect(options, callback) {
      const host = options.hostname.replace(/^\[|\]$/g, "");
      if (allowed.has(host)) {
        connectAnywhere(options, callback);
      } else if (isIP(host) && isPrivateAddress(host)) {
        // Literal addresses never go through lookup.
        callback(new PrivateAddressError(host), null);
      } else {
        connectPublic(options, callback);
      }
    },
  });
}
