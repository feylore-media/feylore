// Readium creates local chapter frames and stylesheet URLs. Script permissions
// deliberately retain Helmet's defaults; publication code must not execute.
export const productionContentSecurityPolicy = {
  directives: {
    frameSrc: ["'self'", "blob:"],
    styleSrc: ["'self'", "https:", "'unsafe-inline'", "blob:"],
  },
};
