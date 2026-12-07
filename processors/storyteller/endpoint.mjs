import { lookup } from "node:dns";
import { isIP, BlockList } from "node:net";
import { Agent } from "undici";

const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["169.254.0.0", 16],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
])
  blocked.addSubnet(address, prefix, "ipv4");
blocked.addAddress("::", "ipv6");
blocked.addSubnet("fe80::", 10, "ipv6");
blocked.addSubnet("ff00::", 8, "ipv6");

export function configuredEndpoint(value) {
  const url = new URL(value);
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !url.hostname ||
    Number(url.port || 443) < 1
  )
    throw new Error("invalid_configured_endpoint");
  return url;
}

function check(address) {
  const family = isIP(address);
  if (!family || blocked.check(address, family === 6 ? "ipv6" : "ipv4"))
    throw new Error("blocked_endpoint_address");
}

// Each new socket resolves the single administrator-selected host. Validate
// every answer and use those same answers to connect, including on reconnect.
export function endpointAgent(url, resolve = lookup) {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname)) check(hostname);
  return new Agent({
    connect: {
      timeout: 10000,
      lookup(host, options, callback) {
        if (host !== hostname)
          return callback(new Error("endpoint_host_changed"));
        resolve(host, { all: true }, (error, answers) => {
          if (error) return callback(error);
          try {
            if (!answers?.length) throw new Error("endpoint_dns_empty");
            for (const answer of answers) check(answer.address);
            const selected = options.family
              ? answers.filter((answer) => answer.family === options.family)
              : answers;
            if (!selected.length) throw new Error("endpoint_dns_family");
            if (options.all) callback(null, selected);
            else callback(null, selected[0].address, selected[0].family);
          } catch (failure) {
            callback(failure);
          }
        });
      },
    },
  });
}
