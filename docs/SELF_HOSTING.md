# TruckPilot AI — găzduire gratuită (self-hosting)

Ghid pas cu pas pentru a rula aplicația **fără costuri lunare**, pentru o singură firmă
(un singur utilizator sau câțiva). Toate valorile între `<paranteze unghiulare>` sunt
exemple: înlocuiți-le cu ale dumneavoastră. **Nu puneți niciodată chei, parole sau tokenuri
reale** în acest fișier, într-un commit, într-un chat sau într-o captură de ecran.

| Componentă | Unde rulează | Cost |
|---|---|---|
| Aplicația Next.js (în Docker) + Caddy (HTTPS automat) | **Oracle Cloud „Always Free”** (VM ARM Ampere A1, Ubuntu 24.04) | 0 $ |
| Baza de date, autentificare, fișiere (documente) | **Supabase Free** (cloud) | 0 $ |
| Adresa web (`https://<nume>.duckdns.org`) + certificat HTTPS | DuckDNS + Let's Encrypt (prin Caddy) | 0 $ |
| Asistentul AI (opțional) | Anthropic API | plătit per utilizare — îl puteți lăsa oprit |

De ce nu Vercel: planul gratuit Vercel (Hobby) este doar pentru uz **necomercial**; o
firmă de transport este uz comercial. Ghidul de producție pe Vercel Pro rămâne
[RUNBOOK.md](RUNBOOK.md); setările Supabase de acolo (§1.3) se aplică și aici.

Alternativa B (pe scurt, la final): pe calculatorul propriu cu Docker Desktop.

Fișierele folosite sunt în [`deploy/selfhost/`](../deploy/selfhost):
`Dockerfile`, `docker-compose.yml`, `Caddyfile`, `.env.production.example`,
`update.sh`, `cron/` (joburi programate), `backup/` (backup + restaurare).

---

## Ce trebuie să știți înainte (limitările planurilor gratuite)

- **Oracle cere un card** la înregistrare, doar pentru verificarea identității (se face o
  autorizare temporară, nu o plată). Resursele „Always Free” nu se taxează.
- **Oracle poate recupera („reclaim”) instanțele Always Free inactive**: dacă timp de 7 zile
  procesorul, rețeaua și memoria rămân foarte jos (sub ~20%), Oracle poate opri instanța.
  O aplicație pentru o firmă cu 8 camioane folosește foarte puține resurse, deci
  **utilizarea zilnică și joburile programate NU garantează** că instanța nu va fi
  considerată inactivă. Soluția sigură: treceți contul pe **Pay As You Go** (Billing →
  Upgrade). Resursele Always Free rămân gratuite și pe Pay As You Go, iar regula de
  recuperare a instanțelor inactive nu se aplică acestor conturi. Setați imediat un
  **buget cu alertă** (Billing → Budgets, ex. 1 $) ca să aflați dacă ceva ar începe să coste.
  Dacă rămâneți pe contul gratuit și instanța este oprită: datele **nu** se pierd (sunt în
  Supabase), porniți instanța din consolă sau refaceți VM-ul cu pașii 2–6 (~30 de minute).
- **Supabase Free pune proiectul pe pauză după ~7 zile fără activitate.** Folosirea zilnică
  a aplicației și joburile programate (pasul 7), care apelează baza de date în fiecare oră,
  îl țin activ. Dacă totuși este pus pe pauză: Supabase Dashboard → proiectul → **Restore
  project** (durează câteva minute; datele rămân).
- **Supabase Free nu face backup automat.** De aceea pasul 7 instalează un backup zilnic
  (bază de date + documente) pe VM, opțional copiat și în Google Drive / OneDrive.
- Limite Supabase Free (la momentul scrierii; verificați pagina de prețuri Supabase):
  500 MB bază de date, 1 GB fișiere, 2 proiecte gratuite — suficient pentru o flotă mică.
- Emailurile de invitare / resetare parolă trimise de Supabase fără SMTP propriu sunt
  limitate la câteva pe oră. Pentru un singur utilizator este suficient.

---

## 1. Proiectul Supabase (gratuit)

1. <https://supabase.com> → cont nou → **New project**: nume `truckpilot`, plan **Free**,
   regiune apropiată de serverul Oracle (ex. Frankfurt pentru Europa, `us-east-1` pentru
   SUA). Generați o parolă puternică de bază de date (fără caracterele `@ : / ? # "`, ca să
   nu fie nevoie de codare în URL) și salvați-o în managerul de parole.
2. Notați (Project Settings → **API Keys**):
   - URL-ul proiectului: `https://<project-ref>.supabase.co`
   - cheia **publishable** (`sb_publishable_…`) — publică, ajunge în browser;
   - o cheie **secret** (`sb_secret_…`) — SECRETĂ, ocolește RLS; doar pe server.
3. Notați șirul de conexiune: butonul **Connect** (sus) → **Session pooler** (port 5432):
   `postgresql://postgres.<project-ref>:<PAROLA-DB>@aws-0-<regiune>.pooler.supabase.com:5432/postgres`.
   Folosiți *Session pooler*, nu „Direct connection” (care pe planul gratuit merge doar
   prin IPv6) și nu „Transaction pooler” (port 6543, nepotrivit pentru `pg_dump`).
4. Setările de autentificare: urmați [RUNBOOK.md §1.3](RUNBOOK.md#13-auth-settings-dashboard--authentication)
   (înregistrare publică **oprită**, parolă minim 12 caractere, șabloanele de email din
   `supabase/templates/`). La **Site URL** puneți `https://<nume>.duckdns.org`, iar la
   **Redirect URLs** `https://<nume>.duckdns.org/auth/confirm` (adresa de la pasul 3).
5. Schema bazei de date se aplică la pasul 5 (după ce aveți serverul).

---

## 2. Contul Oracle Cloud și mașina virtuală

1. <https://www.oracle.com/cloud/free/> → **Start for free**. Alegeți cu atenție **Home
   Region** (nu se mai poate schimba; resursele Always Free ARM sunt doar în ea), de
   preferat aproape de regiunea Supabase. Introduceți cardul pentru verificare.
2. (Recomandat, vezi limitările de mai sus) Billing → **Upgrade to Pay As You Go** +
   Billing → **Budgets** → buget lunar 1 $ cu alertă pe email.
3. Meniu → **Compute → Instances → Create instance**:
   - Name: `truckpilot`
   - Image: **Canonical Ubuntu 24.04** (varianta *aarch64*, selectată automat pentru ARM)
   - Shape: **Ampere → VM.Standard.A1.Flex**, **2 OCPU, 12 GB** memorie (1 OCPU / 6 GB
     ajunge și el; construirea imaginii durează doar mai mult). Limita gratuită totală
     este în prezent 4 OCPU / 24 GB.
   - Networking: *Create new virtual cloud network* + *public subnet*, **Assign a public
     IPv4 address**: da.
   - SSH keys: **Generate a key pair** → descărcați cheia privată (`.key`) și păstrați-o.
   - Boot volume: implicit (≈ 47 GB; până la 200 GB sunt gratuiți).
   - **Create**. Dacă apare „Out of capacity”, reîncercați mai târziu sau alegeți alt
     *Availability Domain* (pe conturile Pay As You Go apare mult mai rar).
4. Notați **Public IP address** din pagina instanței.
5. **Deschideți porturile 80 și 443 în rețeaua Oracle**: în pagina instanței → *Subnet* →
   *Security Lists* → *Default Security List* → **Add Ingress Rules**:
   - Source CIDR `0.0.0.0/0`, IP Protocol **TCP**, Destination Port Range **80**
   - Source CIDR `0.0.0.0/0`, IP Protocol **TCP**, Destination Port Range **443**
   - (opțional, HTTP/3) Source CIDR `0.0.0.0/0`, IP Protocol **UDP**, port **443**
6. Conectați-vă prin SSH (de pe Windows merge din PowerShell):

   ```bash
   ssh -i <cale/catre/cheia.key> ubuntu@<IP-PUBLIC>
   ```
   (Pe Linux/macOS, întâi `chmod 600 <cheia.key>`.)

---

## 3. Pregătirea serverului (o singură dată)

Toate comenzile de mai jos se rulează pe VM, ca utilizatorul `ubuntu`.

**3.1 Firewall-ul din VM.** Imaginile Ubuntu de la Oracle blochează implicit tot în afară
de SSH (iptables), chiar dacă porturile sunt deschise în Security List. Faceți acest pas
**înainte** de a instala Docker:

```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT
sudo netfilter-persistent save
sudo iptables -L INPUT -n --line-numbers   # cele 3 reguli ACCEPT trebuie să fie ÎNAINTEA liniei REJECT
```
Nu activați `ufw` în paralel cu aceste reguli.

**3.2 Actualizări, Docker și utilitare:**

```bash
sudo apt-get update && sudo apt-get -y upgrade
sudo apt-get install -y docker.io docker-compose-v2 git jq curl unattended-upgrades
sudo systemctl enable --now docker
sudo usermod -aG docker ubuntu
exit        # ieșiți și reconectați-vă prin SSH, ca grupul docker să se aplice
```
După reconectare: `docker compose version` trebuie să afișeze o versiune 2.x.

**3.3 Ora serverului** este UTC (implicit). Orele din cron (pasul 7) sunt în UTC.

---

## 4. Adresa web gratuită (DuckDNS)

1. <https://www.duckdns.org> → autentificare (Google, GitHub etc.).
2. Alegeți un subdomeniu, ex. `<nume>` → **add domain** → în câmpul *current ip* puneți
   **IP-ul public** al VM-ului → **update ip**.
3. Verificați de pe calculatorul dumneavoastră: `ping <nume>.duckdns.org` trebuie să arate
   IP-ul VM-ului. IP-ul unei instanțe Oracle rămâne același cât timp instanța există; dacă
   se schimbă vreodată, actualizați-l în DuckDNS.

Tokenul DuckDNS nu este necesar pe server și nu trebuie pus nicăieri în repository.
Dacă mai târziu cumpărați un domeniu propriu (~10 $/an), creați o înregistrare DNS **A**
către IP-ul VM-ului și folosiți acel nume în loc de `<nume>.duckdns.org` (pasul 5 +
Supabase Site URL / Redirect URLs), apoi rulați `deploy/selfhost/update.sh --no-pull`.

---

## 5. Aplicația

**5.1 Codul:**

```bash
cd ~
git clone https://github.com/<proprietar>/truckpilot-ai.git
cd truckpilot-ai
```

**5.2 Configurația** (`.env.production` nu se publică niciodată: e ignorat de git și de
Docker):

```bash
cd ~/truckpilot-ai/deploy/selfhost
cp .env.production.example .env.production
chmod 600 .env.production
openssl rand -hex 32        # copiați rezultatul la CRON_SECRET
nano .env.production        # completați toate valorile REPLACE_...
```

| Variabilă | Valoare | Notă |
|---|---|---|
| `SITE_ADDRESS` | `<nume>.duckdns.org` | fără `https://` |
| `APP_URL` | `https://<nume>.duckdns.org` | fără `/` la final |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` | publică |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | cheia `sb_publishable_…` | publică |
| `SUPABASE_SECRET_KEY` | cheia `sb_secret_…` | **SECRETĂ** |
| `CRON_SECRET` | rezultatul `openssl rand -hex 32` | **SECRETĂ**, min. 32 caractere |
| `ANTHROPIC_API_KEY` | gol (sau cheia Anthropic) | opțional, plătit |
| `APP_ENV` | `production` | verifică configurația la pornire |

Important: `NEXT_PUBLIC_*` și `APP_URL` sunt incluse în aplicație **la construirea
imaginii** (build args). Dacă le schimbați, reconstruiți: `./update.sh --no-pull`.
Secretele (`SUPABASE_SECRET_KEY`, `CRON_SECRET`, `ANTHROPIC_API_KEY`) **nu** intră în
imagine; containerul le primește doar la rulare.

**5.3 Schema bazei de date** (migrațiile din `supabase/migrations`, inclusiv bucket-ul
privat `documents`). Supabase CLI rulează într-un container temporar, nu trebuie
instalat nimic:

```bash
cd ~/truckpilot-ai
read -rsp "URL Supabase (Session pooler, cu parola): " SUPABASE_DB_URL; echo; export SUPABASE_DB_URL
docker run --rm -it -v "$PWD/supabase:/work/supabase" -w /work -e SUPABASE_DB_URL node:22-slim \
  sh -c 'npx --yes supabase@3.7.0 db push --dry-run --remote="$SUPABASE_DB_URL"'   # verificare
docker run --rm -it -v "$PWD/supabase:/work/supabase" -w /work -e SUPABASE_DB_URL node:22-slim \
  sh -c 'npx --yes supabase@3.7.0 db push --remote="$SUPABASE_DB_URL"'
```
(Varianta de pe un PC cu Node.js: `npx supabase login`, `npx supabase link --project-ref
<project-ref>`, apoi `npx supabase db push --remote`. Atenție: cu Supabase CLI v3, fără
`--remote` comanda țintește baza **locală**.) `db push` nu rulează niciodată datele demo.

**5.4 Construire și pornire** (prima construire durează 5–15 minute pe ARM):

```bash
cd ~/truckpilot-ai/deploy/selfhost
docker compose --env-file .env.production up -d --build
docker compose --env-file .env.production ps        # app: healthy, caddy: running
```
Folosiți **mereu** `--env-file .env.production` cu `docker compose` în acest folder.
Caddy obține singur certificatul HTTPS în primul minut. Deschideți
`https://<nume>.duckdns.org/login` — apare pagina de autentificare.

Verificări rapide:

```bash
curl -sI https://<nume>.duckdns.org/login | grep -iE "^HTTP|strict-transport|content-security|x-frame"
curl -s -o /dev/null -w '%{http_code}\n' https://<nume>.duckdns.org/api/cron/daily   # 401 = protejat
```

---

## 6. Primul administrator

Nu există înregistrare publică; primul cont se creează cu scriptul `bootstrap:admin`.
Pe VM (instalează temporar dependențele într-un volum Docker, apoi îl șterge):

```bash
cd ~/truckpilot-ai
read -rp  "Email administrator: " BOOTSTRAP_ADMIN_EMAIL
read -rsp "Parolă (min. 12 caractere, litere + cifre/simboluri): " BOOTSTRAP_ADMIN_PASSWORD; echo
export BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD BOOTSTRAP_ADMIN_NAME="<Nume Prenume>"
docker run --rm -it -v "$PWD:/work" -v tp-admin-modules:/work/node_modules -w /work \
  --env-file deploy/selfhost/.env.production \
  -e BOOTSTRAP_ADMIN_EMAIL -e BOOTSTRAP_ADMIN_PASSWORD -e BOOTSTRAP_ADMIN_NAME \
  node:22-slim sh -c 'npm ci --no-audit --no-fund && npm run bootstrap:admin'
docker volume rm tp-admin-modules
unset BOOTSTRAP_ADMIN_PASSWORD
```
(De pe un PC cu Node.js 22: aceleași variabile plus `NEXT_PUBLIC_SUPABASE_URL` și
`SUPABASE_SECRET_KEY`, apoi `npm ci && npm run bootstrap:admin`.) Detalii și utilizatori
suplimentari: [RUNBOOK.md §3](RUNBOOK.md#3-first-admin-and-users).

---

## 7. Cron și backup

Pe Vercel, joburile programate le pornea Vercel Cron. Aici le pornește `cron` de pe VM,
care apelează `/api/cron/daily` (zilnic) și `/api/cron/hourly` (din oră în oră) cu
`CRON_SECRET`, și face backup zilnic. Secretele stau într-un fișier pe care îl poate citi
doar root; scripturile nu le pun niciodată în linia de comandă.

**7.1 Fișierul de configurare** `/etc/truckpilot/ops.env`:

```bash
sudo install -d -m 700 /etc/truckpilot
sudo install -m 600 /dev/null /etc/truckpilot/ops.env
sudo nano /etc/truckpilot/ops.env
```
Conținut (înlocuiți valorile):

```ini
APP_URL=https://<nume>.duckdns.org
CRON_SECRET=<aceeasi valoare ca in .env.production>
SUPABASE_DB_URL=postgresql://postgres.<project-ref>:<PAROLA-DB>@aws-0-<regiune>.pooler.supabase.com:5432/postgres
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SECRET_KEY=<cheia sb_secret_...>
BACKUP_DIR=/var/backups/truckpilot
KEEP_DAILY=14
KEEP_WEEKLY=8
# opțional, copie în afara serverului (vezi 7.4):
# RCLONE_REMOTE=gdrive:truckpilot-backup
```

**7.2 Instalarea scripturilor și a programului cron** (copii deținute de root):

```bash
cd ~/truckpilot-ai
sudo install -d -m 755 /usr/local/lib/truckpilot
sudo install -m 755 deploy/selfhost/cron/call-cron.sh deploy/selfhost/backup/*.sh /usr/local/lib/truckpilot/
sudo install -m 644 deploy/selfhost/cron/truckpilot-cron /etc/cron.d/truckpilot
```
Program (UTC): zilnic 09:17 (mentenanță), în fiecare oră la minutul 7 (HOS), backup zilnic
03:41. După o actualizare care modifică aceste fișiere, repetați comenzile `install`.

**7.3 Test manual:**

```bash
sudo /usr/local/lib/truckpilot/call-cron.sh hourly     # {"schedule":"hourly",...,"status":"ok"}
sudo /usr/local/lib/truckpilot/backup.sh               # "backup finished OK"
sudo ls -lh /var/backups/truckpilot/db/daily
journalctl -t truckpilot-cron -t truckpilot-backup --since today   # jurnalele programate
```

Ce conține backup-ul (`/var/backups/truckpilot`):
- `db/daily/truckpilot-db-<data>.dump` — `pg_dump` al schemelor `public`, `app`, `auth`
  (utilizatorii), `storage` (metadatele fișierelor) și istoricul migrațiilor, format
  „custom” comprimat (gzip intern). Clientul `pg_dump` rulează din imaginea oficială
  `postgres:17-alpine`; nu trebuie instalat nimic. Ultimele **14** zilnice + **8**
  săptămânale (`db/weekly`, duminica).
- `.counts.tsv` — numărul de rânduri din fiecare tabel, **citit înapoi din dump** (așa se
  verifică la fiecare rulare că arhiva e completă și lizibilă); `.meta` — versiuni și
  ultima migrație.
- `storage/documents/...` — copie incrementală a documentelor (PDF/poze), descărcate prin
  API-ul Supabase Storage cu cheia secretă (lista vine din baza de date, deci nu e nevoie
  de chei S3 separate). Fișierele noi se descarcă, cele existente nu se mai descarcă; un
  document șters din aplicație rămâne în copie.

**7.4 (Recomandat) Copie în afara serverului cu rclone** — dacă VM-ul dispare, backup-ul
de pe el dispare și el. Google Drive (15 GB gratuit) sau OneDrive (5 GB) sunt suficiente:

```bash
curl -fsSL https://rclone.org/install.sh | sudo bash
sudo rclone config        # n → nume "gdrive" → tip "drive" → urmați pașii (autorizare în browser)
sudo sed -i 's/^# RCLONE_REMOTE=/RCLONE_REMOTE=/' /etc/truckpilot/ops.env
sudo /usr/local/lib/truckpilot/backup.sh && sudo rclone ls gdrive:truckpilot-backup | head
```
Pe server, VM-ul neavând ecran, `rclone config` vă dă o comandă `rclone authorize ...` de
rulat pe calculatorul propriu (unde are browser); urmați instrucțiunile afișate. Arhivele
vechi de pe Drive se șterg după aceeași perioadă de păstrare.

---

## 8. Restaurare

> ⚠️ **Restaurarea ÎNLOCUIEȘTE datele din baza țintă.** Faceți întâi un backup proaspăt,
> opriți aplicația (`docker compose --env-file .env.production stop app`) și verificați de
> două ori ținta. Scriptul cere tastarea cuvântului `RESTORE` și nu citește niciodată
> ținta din `/etc/truckpilot/ops.env` (ca să nu loviți producția din greșeală).

Scenariul obișnuit — proiectul Supabase a fost pierdut / șters:

1. Creați un proiect Supabase nou (pasul 1) și aplicați schema (pasul 5.3) **din aceeași
   versiune a aplicației** ca backup-ul (`latest_migration` din fișierul `.meta`; dacă e
   nevoie: `git checkout <commit>` înainte de `db push`).
2. Datele (tabelele aplicației + utilizatorii), într-o singură tranzacție, cu verificarea
   numărului de rânduri la final:
   ```bash
   sudo /usr/local/lib/truckpilot/restore.sh --mode data \
     --dump /var/backups/truckpilot/db/daily/truckpilot-db-<data>.dump
   ```
   Scriptul cere URL-ul bazei **noi** (Session pooler, intrare ascunsă), afișează ținta și
   cere confirmarea `RESTORE`. Dacă ceva eșuează, tranzacția se anulează (ținta rămâne
   neschimbată).
3. Documentele (nu suprascrie nimic existent; `--dry-run` doar listează):
   ```bash
   sudo /usr/local/lib/truckpilot/restore.sh --storage-only \
     --dump /var/backups/truckpilot/db/daily/truckpilot-db-<data>.dump
   ```
   (cere URL-ul și cheia secretă a proiectului nou, cu intrare ascunsă)
4. Actualizați `.env.production` și `/etc/truckpilot/ops.env` cu URL-ul și cheile noi,
   setările de autentificare (pasul 1.4), apoi `deploy/selfhost/update.sh --no-pull`.

Pentru a scoate doar câteva rânduri dintr-un backup: restaurați-l cu `--mode full` într-o
bază **goală** (de ex. pe un Supabase local, `npx supabase start`, apoi
`createdb`), și copiați manual rândurile. `restore.sh --help` descrie toate opțiunile.
Faceți măcar o dată un test de restaurare, înainte să aveți nevoie de el.

---

## 9. Actualizări

```bash
cd ~/truckpilot-ai
deploy/selfhost/update.sh
```
Scriptul face `git pull`; dacă au apărut migrații noi, face întâi un backup al bazei,
arată ce migrații se aplică (dry run), cere confirmare și rulează `supabase db push`;
apoi reconstruiește imaginea și repornește aplicația (câteva secunde de întrerupere) și
așteaptă să fie „healthy”. `update.sh --no-pull` doar reconstruiește (după modificarea
`.env.production`). Echivalentul manual:

```bash
git pull --ff-only
# doar dacă s-au adăugat fișiere în supabase/migrations: backup + comanda db push de la 5.3
cd deploy/selfhost && docker compose --env-file .env.production up -d --build && docker image prune -f
```
Actualizările de securitate Ubuntu se instalează automat (`unattended-upgrades`); o dată
pe lună rulați și `sudo apt-get update && sudo apt-get -y upgrade` și, dacă se cere,
`sudo reboot` (containerele pornesc singure: `restart: unless-stopped`).

---

## 10. Probleme frecvente

| Simptom | Cauză / soluție |
|---|---|
| Site-ul nu se deschide deloc (timeout) | Porturile 80/443 nu sunt deschise: verificați **ambele** locuri — Security List în Oracle (pasul 2.5) **și** iptables pe VM (pasul 3.1, regulile ACCEPT înaintea REJECT). `sudo ss -tlnp \| grep -E ':80\|:443'` trebuie să arate docker-proxy. |
| **502 Bad Gateway** de la Caddy | Aplicația nu rulează sau încă pornește. `docker compose --env-file .env.production ps` și `... logs --tail 100 app`. Un mesaj `Invalid production environment configuration:` listează variabilele greșite (doar numele, niciodată valorile) — corectați `.env.production` și rulați `update.sh --no-pull`. |
| Eroare de certificat / „connection not private” | DuckDNS nu arată spre IP-ul VM-ului, sau portul 80 e blocat (Let's Encrypt verifică prin portul 80). `docker compose --env-file .env.production logs caddy` arată motivul. Nu ștergeți volumul `caddy-data` (conține certificatele; Let's Encrypt limitează numărul de certificate noi pe săptămână). |
| Autentificarea merge, dar linkurile din emailuri duc la `localhost` | Site URL / Redirect URLs din Supabase (pasul 1.4) și `APP_URL`. |
| Aplicația dă erori la toate paginile, Supabase Dashboard arată „Paused” | Proiectul Supabase a fost pus pe pauză: **Restore project** în dashboard, așteptați câteva minute. |
| VM-ul nu mai răspunde, în consola Oracle instanța e „Stopped” | Posibil recuperată ca inactivă: **Start** din consolă. Pentru a evita repetarea: Pay As You Go (vezi limitările). Datele sunt în Supabase + backup. |
| `call-cron.sh` răspunde `401` | `CRON_SECRET` din `/etc/truckpilot/ops.env` diferă de cel din `.env.production` (sau aplicația n-a fost repornită după schimbare). |
| `backup.sh`: „cannot connect” / timeout | Folosiți șirul **Session pooler** (pasul 1.3), cu parola corectă; proiectul să nu fie pe pauză. |
| Construirea imaginii eșuează cu „Build arg … is empty” | Lipsește `--env-file .env.production` din comanda `docker compose`. |
| Disc plin | `docker system df`, `docker image prune -f`, `sudo du -sh /var/backups/truckpilot/*`. |

---

## B. Varianta pe calculatorul propriu (Windows / Mac / Linux)

Același `docker-compose.yml`, pe un PC care stă pornit (Docker Desktop instalat):

1. `git clone ...`, apoi în `deploy/selfhost`: `.env.production` ca la pasul 5.2, cu:
   `SITE_ADDRESS=:80`, `APP_URL=http://<IP-ul-PC-ului-in-retea>` (ex. `http://192.168.1.50`)
   și `APP_ENV=` (gol: verificarea strictă cere HTTPS). Supabase Site URL / Redirect URLs
   la fel (`http://192.168.1.50/auth/confirm`).
2. `docker compose --env-file .env.production up -d --build` → aplicația e accesibilă din
   rețeaua locală la `http://192.168.1.50`. Fără HTTPS, folosiți-o doar în rețeaua
   proprie.
3. Acces din afara biroului:
   - **Cloudflare Tunnel** (gratuit, dar necesită un domeniu propriu adăugat în Cloudflare,
     ~10 $/an): Cloudflare Zero Trust → Networks → Tunnels → creați un tunel, copiați
     tokenul în `.env.production` ca `CLOUDFLARE_TUNNEL_TOKEN=...`, iar la *Public hostname*
     puneți `app.<domeniu>` → serviciu `http://caddy:80`. Creați
     `deploy/selfhost/docker-compose.override.yml`:
     ```yaml
     services:
       cloudflared:
         image: cloudflare/cloudflared:latest
         command: tunnel --no-autoupdate run
         environment:
           TUNNEL_TOKEN: ${CLOUDFLARE_TUNNEL_TOKEN}
         restart: unless-stopped
     ```
     Apoi `APP_URL=https://app.<domeniu>`, `APP_ENV=production`, Supabase URL-urile
     corespunzătoare, și `docker compose --env-file .env.production up -d --build`.
   - Alternativ, fără domeniu: o rețea privată precum Tailscale (gratuit pentru uz
     personal), accesibilă doar de pe dispozitivele dumneavoastră.
4. Cron și backup: scripturile din pasul 7 rulează pe Linux/macOS; pe Windows, rulați-le
   din WSL (Ubuntu). Calculatorul trebuie să fie pornit la orele programate.
