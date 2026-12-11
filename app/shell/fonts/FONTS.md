# Fonts in Project Brain

All three families are under the SIL Open Font License, Version 1.1. The licence text, with each family's copyright line,
is in the OFL-*.txt file next to the fonts. They may be bundled with the app and given away with it; they may not be sold
on their own. None has a Reserved Font Name.

| File | Family | Weights | Subset | Copyright | Source | SHA-256 |
|---|---|---|---|---|---|---|
| michroma-latin-400-normal.woff2 | Michroma | 400 | Latin | Copyright 2011 The Michroma Project Authors (https://github.com/googlefonts/Michroma-font) | @fontsource/michroma 5.3.0 | 754fdb31c9906e82cf9c0ecb1d0b528073818fc2c418a39932c83a34cca027b6 |
| michroma-latin-ext-400-normal.woff2 | Michroma | 400 | Latin Extended | Copyright 2011 The Michroma Project Authors (https://github.com/googlefonts/Michroma-font) | @fontsource/michroma 5.3.0 | 389fd1a84c8a275eea953ff215a11396982d8091591075733af086b400a9b2c5 |
| chivo-latin-wght-normal.woff2 | Chivo | 100 to 900 (variable) | Latin | Copyright 2019 The Chivo Project Authors (https://github.com/Omnibus-Type/Chivo) | @fontsource-variable/chivo 5.3.0 | 499c79a165e69a65cd2e1823c1a1ae822d7d5a09d2b10b5a8b831fdb15f2ff45 |
| chivo-latin-ext-wght-normal.woff2 | Chivo | 100 to 900 (variable) | Latin Extended | Copyright 2019 The Chivo Project Authors (https://github.com/Omnibus-Type/Chivo) | @fontsource-variable/chivo 5.3.0 | 737fd7c57fc4dd52cf5738f1c0a6726a54c5860dfbc0560bce72299b8dda32e5 |
| chivo-mono-latin-wght-normal.woff2 | Chivo Mono | 100 to 900 (variable) | Latin | Copyright 2019 The Chivo Project Authors (https://github.com/Omnibus-Type/Chivo) | @fontsource-variable/chivo-mono 5.3.0 | c00775f8ecb034b6c193c7b253d698cfe882a1d6c0df67299a3d5382c2e82216 |
| chivo-mono-latin-ext-wght-normal.woff2 | Chivo Mono | 100 to 900 (variable) | Latin Extended | Copyright 2019 The Chivo Project Authors (https://github.com/Omnibus-Type/Chivo) | @fontsource-variable/chivo-mono 5.3.0 | 479a6414d1d35c272018d9a6effde625afbac888bf75c48868652284cbb8b7d6 |

Licence texts, copied unchanged from the Google Fonts repository:

| File | Family | Licence | Source | SHA-256 |
|---|---|---|---|---|
| OFL-Michroma.txt | Michroma | SIL Open Font License, Version 1.1 | google/fonts `ofl/michroma/OFL.txt` | 33c39ce59a45bfb0dae3280e98bdb46be59d6d68efc62d4dc5fae90a26d2f393 |
| OFL-Chivo.txt | Chivo | SIL Open Font License, Version 1.1 | google/fonts `ofl/chivo/OFL.txt` | c9b69fa18c372df2b187b49efc57b1ea643b86a938e5af32f6b5a7af1017c891 |
| OFL-ChivoMono.txt | Chivo Mono | SIL Open Font License, Version 1.1 | google/fonts `ofl/chivomono/OFL.txt` | c9b69fa18c372df2b187b49efc57b1ea643b86a938e5af32f6b5a7af1017c891 |

Notes:

- `OFL-Chivo.txt` and `OFL-ChivoMono.txt` are identical (Google Fonts keeps one text for both). It gives Chivo Mono the
  line "Copyright 2019 ...". Chivo Mono's own font metadata and the Fontsource licence file say "Copyright 2018". The
  Google Fonts text is the one recorded here.
- Chivo and Chivo Mono are variable fonts (weight 100 to 900). Michroma has one weight (400).
- `look.css` declares the families as `Michroma`, `Chivo` and `Chivo Mono` with its own `@font-face` rules (not
  Fontsource's names). The unicode ranges for Latin and Latin Extended are the ones Fontsource publishes.

Upstream: https://github.com/google/fonts/tree/main/ofl/michroma, /ofl/chivo, /ofl/chivomono (METADATA.pb: license "OFL").
Licence texts taken from google/fonts commit 24ddc1f324cac5d9f5aedca126d298f56e3f1640.
Taken on 2026-11-06 by the Coder with `npm pack <package>@5.3.0` in a scratch folder (not installed in the project).
Package integrity strings (`npm view <package>@5.3.0 dist.integrity`):

- @fontsource/michroma 5.3.0: sha512-9sbGD7ek1hGvq0TmgNPFbuI3k7qwXVdZ+zCDsTHDGRIQqfYrpYWwEYcwH2fzOtvn8uiGqzAoJ72vuFE3v/hDdg==
- @fontsource-variable/chivo 5.3.0: sha512-lbYs65CyAE3RDvZjiFSt2HYF/cPl/2wB3RSBzSlRqPxYw5uqA/Ux/Wa/BuDEKo72NXmiR9F5ba8FXqJnooRhSA==
- @fontsource-variable/chivo-mono 5.3.0: sha512-S96WUAZDi9vm1YY35jhLhArRcfEp0Qcnh4xGdtVl8Ffm4QbRcfpArkyklHlsug8xv4Y9MfVn/DWIerOB1PQUMA==
