# TruckPilot AI — Product Specification (from the product owner)

Build a professional trucking management SaaS web application for the US trucking industry. Real, functional application — not a static dashboard or visual prototype.

## 1. Purpose
Users: truck drivers, dispatchers, safety departments, fleet managers, company administrators. Manage drivers, loads, Hours of Service (HOS), DOT compliance workflows, documents, fleet operations.

## 2. Stack
Next.js (App Router), TypeScript, React, Tailwind CSS, shadcn/ui, Supabase (PostgreSQL + Auth + Storage), Recharts, Zod, Anthropic API (AI features, server-side only), Vercel deployment. Clean, modular, scalable architecture.

## 3. Design / UX
Premium enterprise SaaS dashboard. Dark navy sidebar, white/light-gray workspace, blue accent. Responsive desktop + tablet. Professional data tables, interactive charts, status badges, search & filtering, modals, notifications, loading states, empty states. Must look like a professional fleet management platform, not a generic template.

## 4. Roles (RBAC)
- ADMIN: full access; manage users, drivers, company settings; all reports.
- DISPATCHER: view assigned drivers; create/manage loads; driver availability; view HOS.
- SAFETY: review driver logs; investigate violations; review documents; compliance workflows.
- DRIVER: own profile; own HOS; assigned loads; upload documents; personal history.
Users only access data permitted by role AND company.

## 5. Dashboard
Stats (all from DB): total drivers, active drivers, available drivers, on duty, in sleeper berth, on break, HOS warnings, active loads, pending deliveries, completed loads.
Plus: fleet activity chart, driver status overview, recent activity, important notifications, HOS alerts.

## 6. Driver management
Fields: full name, driver ID, phone, email, CDL number, CDL expiration, state, assigned truck, assigned trailer, co-driver, employment status, time zone, company.
Features: create, edit, delete/deactivate, search, filter by status, driver history, assigned loads, HOS history.

## 7. HOS & DOT module (critical)
Deterministic HOS engine for US property-carrying CMV drivers, configurable rules: 11-hour driving limit, 14-hour window, 30-minute break, 60h/7d and 70h/8d cycles, 34-hour restart, sleeper berth provisions, split sleeper (7/3, 8/2), applicable exceptions/exemptions (configurable).
Duty statuses: OFF DUTY, SLEEPER BERTH, DRIVING, ON DUTY NOT DRIVING.
Display: available driving time, available shift time, available cycle time, time until required break, time until shift expiration, time until cycle expiration, next available reset time. Visual HOS timeline (ELD-style graph grid). Accurate timestamps, configurable time zones.
RULES: calculations are deterministic backend logic, NEVER AI. Store raw duty-status events; compute remaining hours from events. Unit tests for all scenarios. Based on FMCSA 49 CFR Part 395; clearly identify assumptions, exceptions, configurations needing verification. Never claim legal compliance until independently validated.

## 8. Cycle calculator
60/7 and 70/8, recap hours, previous duty days, available cycle hours, projected availability, 34-hour restart tracking. Daily recap table (e.g. Mon 8h, Tue 10h…). Show how hours affect future availability. Clearly distinguish actual historical duty time from projected availability.

## 9. Dispatch
Load fields: load ID, pickup location, delivery location, pickup datetime, delivery datetime, broker, rate, miles, driver, truck, trailer, status, special instructions.
Statuses: Available, Assigned, Dispatched, Picked Up, In Transit, Delivered, Cancelled.
Dispatchers: create loads, assign drivers/trucks, update status, load history, search, filter.

## 10. Documents
Types: BOL, POD, rate confirmations, CDL, insurance, inspection reports, other. PDF + image uploads, preview, categorization, upload date, driver association, load association, expiration alerts.

## 11. Safety department
Dashboard: HOS warnings, potential violations, driver log review, missing documents, expiring CDL, expiring insurance, driver compliance history, investigation notes, audit trail.
Never silently modify driver logs. Every correction has: original value, proposed value, reason, requesting user, approval status, timestamp.

## 12. AI assistant ("TruckPilot AI Assistant")
Explain HOS calculations, why a driver cannot drive, summarize logs, identify missing info, explain cycle recap, analyze uploaded documents, answer operations questions, generate activity summaries. Must use verified app data and backend calculation results (tool calls into the deterministic engine). Must never modify HOS logs, reset hours, or approve compliance changes.

## 13. Reports
Driver activity, HOS usage, cycle utilization, load performance, miles driven, revenue per load, revenue per mile, delivery performance, compliance events. Date filters, CSV export.

## 14. Database
Normalized PostgreSQL. Suggested tables: companies, users, company_memberships, drivers, trucks, trailers, driver_assignments, duty_status_events, hos_calculations, loads, load_assignments, documents, violations, safety_reviews, audit_logs, notifications, company_settings. Relationships, FKs, indexes, RLS, access policies, validation. Multi-tenant with strict tenant isolation.

## 15. Security
Secure auth, RBAC, tenant isolation, Supabase RLS, input validation, secure file storage, API protection, audit logging. No secret keys in frontend code.

## 16. Phases
1. Project setup, design system, authentication, dashboard, sidebar navigation
2. Driver management, truck management, database integration
3. HOS engine, cycle calculator, duty timeline, automated tests
4. Dispatch, loads, documents
5. Safety department, reports, analytics
6. AI assistant, AI document analysis, AI summaries
7. Security review, testing, production deployment

## 17. Rules
Inspect project dir first; init if none. Detailed implementation plan before coding. Real functionality, no mock buttons. All pages connected to the DB. Reusable components. Business logic separate from UI. TypeScript throughout. Proper error handling. Test every major feature. Never fabricate real driver or regulatory data. Clearly marked demo data only when necessary.
