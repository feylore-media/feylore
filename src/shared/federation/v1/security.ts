export interface SignedHttpHeaders {
  signatureInput: string;
  signature: string;
  contentDigest: string;
  keyId: string;
  timestamp: string;
  nonce: string;
}

export interface MessageSigner {
  signRequest(input: {
    method: string;
    targetUrl: string;
    body: string;
    keyId: string;
    nonce: string;
    issuedAt: Date;
  }): Promise<SignedHttpHeaders>;
}

export interface MessageVerifier {
  verifyRequest(input: {
    method: string;
    targetUrl: string;
    body: string;
    headers: SignedHttpHeaders;
    publicKeyPem: string;
  }): Promise<{ valid: boolean; reason?: string }>;
}

export interface ReplayProtectionCheck {
  issuedAt: string;
  nonce: string;
  maxSkewSeconds?: number;
  hasSeenNonce: (nonce: string) => Promise<boolean> | boolean;
}

/**
 * Validates timestamp freshness window and nonce uniqueness for replay defense.
 */
export async function validateReplayWindow(
  check: ReplayProtectionCheck,
  now = new Date(),
): Promise<{ ok: boolean; reason?: string }> {
  const issuedMs = Date.parse(check.issuedAt);
  if (!Number.isFinite(issuedMs)) {
    return { ok: false, reason: "invalid_timestamp" };
  }
  const maxSkewMs = (check.maxSkewSeconds ?? 300) * 1000;
  if (Math.abs(now.getTime() - issuedMs) > maxSkewMs) {
    return { ok: false, reason: "timestamp_outside_window" };
  }
  const seen = await check.hasSeenNonce(check.nonce);
  if (seen) {
    return { ok: false, reason: "replayed_nonce" };
  }
  return { ok: true };
}

/**
 * Matches normalized hostnames against exact or label-boundary wildcard rules.
 * `*.example.com` matches `sub.example.com` and `a.b.example.com`, but
 * explicitly excludes the apex `example.com`.
 */
export function matchDomainPattern(hostname: string, pattern: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  const rule = pattern.trim().toLowerCase().replace(/\.+$/, "");
  if (!host || !rule) return false;
  if (rule.startsWith("*.")) {
    const suffix = rule.slice(2);
    if (!suffix || host === suffix) return false;
    return host.endsWith(`.${suffix}`);
  }
  return host === rule;
}

/**
 * Evaluates whitelist/blacklist domain policy; block rules always override allow rules.
 */
export function isDomainPermitted(
  hostname: string,
  policy: {
    mode: "allowlist" | "blocklist";
    allowRules: string[];
    blockRules: string[];
  },
): boolean {
  if (policy.blockRules.some((rule) => matchDomainPattern(hostname, rule))) {
    return false;
  }
  if (policy.mode === "blocklist") return true;
  return policy.allowRules.some((rule) => matchDomainPattern(hostname, rule));
}
