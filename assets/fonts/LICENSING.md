# Feylore — Bundled Font Licensing

All bundled fonts are self-hosted and served from the application. No external
font CDN requests are made at runtime.

## Vendored families

| Family                | License      | Source                                        | Notes                           |
|-----------------------|--------------|-----------------------------------------------|---------------------------------|
| Libre Baskerville     | OFL 1.1      | @fontsource/libre-baskerville 5.3.1           | Display / heading default       |
| Source Sans 3         | OFL 1.1      | @fontsource-variable/source-sans-3 5.3.2      | UI default (variable weight)    |
| Literata              | OFL 1.1      | @fontsource-variable/literata 5.3.1           | Reading default (variable opsz) |
| IBM Plex Mono         | OFL 1.1      | @fontsource/ibm-plex-mono 5.3.2              | Monospace default               |
| Inter                 | OFL 1.1      | @fontsource-variable/inter 5.3.1             | Accessibility alternative       |
| Atkinson Hyperlegible | OFL 1.1      | @fontsource/atkinson-hyperlegible 5.3.1      | Accessibility / legibility      |
| OpenDyslexic          | OFL 1.1      | @fontsource/opendyslexic 5.3.1               | Dyslexia-friendly               |

Each family directory contains the original `OFL.txt` license file.

## License compliance

All vendored fonts are licensed under the SIL Open Font License 1.1. The OFL
permits bundling, redistribution, and modification provided:

1. The original copyright notice and license text are preserved (each family
   directory contains `OFL.txt`).
2. Reserved Font Names are not used for modified versions.
3. Fonts are not sold by themselves (they are bundled as part of the
   application).

Feylore does not modify any vendored font binary; original upstream WOFF2 files
are shipped unchanged.
