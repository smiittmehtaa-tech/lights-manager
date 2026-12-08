# Lights Manager

Business app for a chandelier & lights import business: vendor Excel
imports, purchase lots, daily sales and date-wise profit.

- Live app: https://smiittmehtaa-tech.github.io/lights-manager/
- Plan, business rules and database design: [CLAUDE.md](CLAUDE.md)
- Database setup: [supabase/schema.sql](supabase/schema.sql)

Built with React + Vite + TypeScript + Tailwind, Supabase, and SheetJS.
Deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push
to `main`.

## Local development

```bash
cp .env.example .env   # then fill in the Supabase URL and anon key
npm install
npm run dev
```
