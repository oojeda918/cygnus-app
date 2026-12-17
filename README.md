# Cygnus

App web para celular que reemplaza la planilla de papel del cierre de turno en bares y pequeños negocios: apertura, gastos con foto, compras, vales, fiados y cierre a ciegas.

- Página: GitHub Pages (estática). Datos, usuarios y fotos: Supabase (plan gratuito).
- Seguridad en la base de datos (reglas por negocio, sede y perfil); esta página solo lleva llaves **publicables**.
- Este repositorio es público y **no contiene datos reales** de ningún negocio.

## Trabajar en local
```bash
npm install
cp .env.example .env.local   # llaves publicables (sb_publishable_…)
npm run dev                  # http://localhost:5173
npm test                     # cálculos y servidor (Vitest)
npx playwright install chromium && npm run test:e2e   # recorridos en tamaño celular
```

## Estructura
`src/core` cálculos puros · `src/data` Supabase y borradores · `src/fotos` compresión · `src/auth` ingreso y PIN · `src/ui` componentes · `src/pantallas` pantallas · `supabase/` migraciones, datos demo y Edge Function · `tests/` pruebas.

Reglas de código: prohibido `innerHTML`/`outerHTML`/`insertAdjacentHTML` (lint) y política de contenido en `index.html`.
