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
