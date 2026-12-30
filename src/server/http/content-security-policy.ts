// Readium creates local chapter frames and stylesheet URLs. Script permissions
// deliberately retain Helmet's defaults; publication code must not execute.
export const productionContentSecurityPolicy = {
  directives: {
    frameSrc: ["'self'", "blob:"],
    styleSrc: ["'self'", "https:", "'unsafe-inline'", "blob:"],
    // Overlay audio is fetched through authorized publication endpoints before
    // the reader creates an object URL; remote media origins remain forbidden.
    mediaSrc: ["'self'", "blob:"],
  },
};

// Scoped CSP for the isolated /readium-host.html iframe only. Readium Web
// injects its own navigator/selector-generator scripts as blob: URLs inside
// readium-navigator-iframe; isolating that frame keeps the main application's
// script-src strictly 'self' while retaining script-src-attr 'none' and
// blocking inline/eval publication scripts.
export const readerHostContentSecurityPolicyHeader = [
  "default-src 'self'",
  "base-uri 'self'",
  "script-src 'self' blob:",
  "script-src-attr 'none'",
  "style-src 'self' https: 'unsafe-inline' blob:",
  "frame-src 'self' blob:",
  "media-src 'self' blob:",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "object-src 'none'",
  "frame-ancestors 'self'",
].join("; ");
