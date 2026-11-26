# CalMed — Healthcare SaaS & Polyclinic Operating System

A modern, full-stack Healthcare Operating System built for polyclinics, hospitals, and pharmacies. CalMed connects clinic records, OPD workflows, pharmacy inventory and billing. Advanced IPD workflows require separate acceptance testing; optional clinical drafting is disabled by default. See [the assisted-pilot runbook](docs/PILOT_RUNBOOK.md) for setup, recovery and readiness limits.

---

## 🚀 Key Modules & Capabilities

- **👨‍⚕️ Doctor Portal**: Real-time queue, patient history, vitals charts, e-prescriptions, and AI Clinical Assistant (SOAP notes, ICD-10 coding, drug interactions, regimen suggestions).
- **🏥 IPD Management**: Inpatient admissions, bed allocations across wards (General, ICU, Private, Semi-Private), surgery scheduling (OT), daily progress notes, and TPA pre-authorizations/claims.
- **👩‍⚕️ Nurse Station**: Medication Administration Record (e-MAR), vitals tracking, shift handovers with automated SBAR notes, and doctor order execution.
- **💼 Reception & Front Desk**: Multi-doctor appointment scheduling, walk-in tokens, bed allocations, IPD/OPD invoice generation, and insurance coverage.
- **💊 Pharmacy**: Stock management, inventory reorder alerts, and one-click prescription dispensing.
- **📊 Admin**: Clinic configuration, doctor commission splits, staff management, and analytics.
- **🌐 Patient Portal**: Appointment booking, prescription download, lab reports, and telemedicine consultations via integrated video calling.

---

## 🛠️ Tech Stack

- **Framework**: [Next.js](https://nextjs.org/) (App Router, Server Components & Server Actions)
- **Language**: [TypeScript](https://www.typescriptlang.org/)
- **Database & ORM**: [PostgreSQL](https://www.postgresql.org/) & [Prisma ORM](https://www.prisma.io/)
- **Authentication**: [Auth.js / NextAuth v5](https://authjs.dev/) (Role-based JWT sessions)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
- **Icons & Animation**: [Lucide React](https://lucide.dev/) & [Motion](https://motion.dev/)
- **AI Engine**: [Google Gemini 2.0 Flash](https://ai.google.dev/) (with offline template fallbacks)
- **Containerization**: [Docker & Docker Compose](https://www.docker.com/)

---

## 📋 Prerequisites

Ensure you have the following installed on your system:
- **Node.js**: v20.x or higher ([Download Node.js](https://nodejs.org/))
- **npm** (comes with Node.js) or **pnpm**
- **Docker** & **Docker Compose** ([Download Docker Desktop](https://www.docker.com/products/docker-desktop/))
- **Git**

---

## ⚡ Quick Start Guide

### 1. Clone the Repository

```bash
git clone https://github.com/Delfrost/Calmed.git
cd Calmed
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Copy the example environment configuration into `.env`:

```bash
# On Linux/macOS
cp .env.example .env

# On Windows PowerShell
copy .env.example .env
```

The default values in `.env.example` work out of the box with the provided Docker setup:
```env
DATABASE_URL="postgresql://postgres:test123@localhost:5432/healthcare_saas?schema=public"
AUTH_SECRET="GENERATE_A_PRIVATE_SECRET_BEFORE_RUNNING"
AUTH_URL="http://localhost:3000"
NEXTAUTH_URL="http://localhost:3000"
NEXTAUTH_SECRET="GENERATE_A_PRIVATE_SECRET_BEFORE_RUNNING"
DEFAULT_CLINIC_ID="clinic-001"
GEMINI_API_KEY="" # Optional: Add your key for live Gemini AI responses
```

---

## Existing Jarvis PostgreSQL

This project uses the existing `jarvis-postgres` container and its existing `healthcare_saas` database. Its image, volume and other databases are preserved. This repository no longer provisions an extra database container or volume.

```powershell
docker start jarvis-postgres
```

Keep `DATABASE_URL` pointed at the existing database. Take a backup with `./scripts/docker-backup.ps1 -Verify` before upgrading. Apply reviewed migrations with `npm run db:deploy`; do not reset or seed the shared database.

---

## 🗄️ Database Initialization & Seeding

Once your PostgreSQL Docker container is running, push the schema migrations and seed the database with demo clinical data:

```bash
# 1. Generate Prisma Client types
npm run db:generate

# 2. Push schema to database
npm run db:deploy

# 3. Seed demo data (clinic, doctors, nurses, patients, beds, prescriptions)
# The shared Jarvis healthcare_saas database must not be seeded or reset.
# Demo seeding is restricted to separate databases named *_demo or *_test.
```

> **Tip:** You can view and edit database records visually using Prisma Studio:
> ```bash
> npm run db:studio
> ```
> Prisma Studio will be available at [http://localhost:5555](http://localhost:5555).

---

## 💻 Running the Application

Start the local development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 🔑 Demo Login Accounts

The database seed provides pre-configured staff accounts for testing each role:

| Role | Email | Password | Dashboard Path |
| :--- | :--- | :--- | :--- |
| **Doctor (Cardiology)** | `doctor@medflow.in` | `doctor123` | `/doctor` |
| **Doctor (General)** | `priya@medflow.in` | `doctor123` | `/doctor` |
| **Nurse** | `nurse@medflow.in` | `nurse123` | `/nurse` |
| **Receptionist** | `receptionist@medflow.in` | `reception123` | `/receptionist` |
| **Pharmacist** | `pharmacist@medflow.in` | `pharma123` | `/pharmacist` |
| **Admin** | `admin@medflow.in` | `admin123` | `/admin` |

---

## 📁 Project Structure

```text
├── prisma/
│   ├── schema.prisma        # Database schema definitions & models
│   ├── seed.ts              # Demo data seed script
│   └── migrations/          # SQL migration history
├── src/
│   ├── app/
│   │   ├── (auth)/          # Authentication pages (login)
│   │   ├── (dashboard)/     # Role-based protected dashboards
│   │   │   ├── admin/       # Administrator console
│   │   │   ├── doctor/      # Doctor EHR, IPD, Telemedicine
│   │   │   ├── nurse/       # Handover, MAR, Vitals
│   │   │   ├── pharmacist/  # Inventory, Dispensing
│   │   │   └── receptionist/# Appointments, IPD Admissions, Billing
│   │   ├── api/             # Next.js route handlers
│   │   ├── patient/         # Public patient portal
│   │   └── layout.tsx       # Root application layout
│   ├── components/          # Shared & domain-specific UI components
│   ├── lib/                 # Auth config, database client, AI prompts
│   ├── middleware.ts        # NextAuth authentication & role routing
│   └── types/               # TypeScript data models and interfaces
├── docker-compose.yml       # Docker configuration for PostgreSQL
├── .env.example             # Template environment variables for the existing Jarvis database
└── README.md
```

---

## 🛠️ Helpful Commands

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts Next.js development server with Turbopack |
| `npm run build` | Builds the production application |
| `npm run start` | Runs the production build |
| `npm run lint` | Runs ESLint checks |
| `npm run db:generate` | Generates TypeScript types from Prisma schema |
| `npm run db:push` | Pushes Prisma schema changes to PostgreSQL |
| `npm run db:migrate` | Creates and applies Prisma migrations |
| `npm run db:seed` | Disposable *_demo / *_test databases only; shared Jarvis database is blocked |
| `npm run db:studio` | Opens visual database explorer at `localhost:5555` |

---

## ❓ Troubleshooting

- **Port 5432 already in use**: If you already have a local PostgreSQL service running, either stop it or change the port mapping in `docker-compose.yml` (e.g., `"5433:5432"`) and update `DATABASE_URL` in `.env` accordingly.
- **Docker container not starting**: Run `docker logs jarvis-postgres` to inspect PostgreSQL startup errors.
- **Prisma Client out of sync**: If schema changes are not reflected in code, run `npm run db:generate` followed by restarting your dev server.

---

## 📄 License

Private & Proprietary. All rights reserved.


## Pilot readiness and verification

Read [docs/PILOT_RUNBOOK.md](docs/PILOT_RUNBOOK.md) before using real patient information. Generate a private secret with `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` and set `AUTH_SECRET`; do not reuse the example secret. Known sample secrets/passwords are rejected in production. Local sample secrets were rotated during hardening, so old local sessions must sign in again.

Use `npm run db:deploy` for migrations, `npm test` for core regression tests, `npm run typecheck` and `npm run build` for code verification. `npm run test:integration` operates on a separate synthetic database; it does not migrate or seed the configured clinic database. Never run the destructive demo seed on clinic data. Production staff use individual private accounts, not demo credentials.

Pricing and pilot enquiries are visible on the home page. No payment gateway or automatic email is configured by these changes. The administrator configured in `SALES_ADMIN_EMAIL` can review saved enquiries. Patient records require reception-issued single-use access codes; phone-number lookup is not a login. Backups, private report storage, provider settings and clinical/business acceptance need the operator's setup and verification described in the runbook.
