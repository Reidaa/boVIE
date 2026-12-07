# Deploy to Railway

The `production` environment of the `boVIE` Railway project deploys `Reidaa/boVIE`, branch `main`.
[Railway Infrastructure as Code](https://docs.railway.com/infrastructure-as-code) in
[`.railway/railway.ts`](../.railway/railway.ts) defines its services, databases, volumes, schedules,
and variables. Railway deploys a commit only after every GitHub workflow for that commit passes.

Railway creates a temporary PR environment for each pull request and deletes it when the
pull request closes. A PR environment copies production and deploys the pull request branch.
It gets an empty PostgreSQL server and its own broker. It does not post to Discord: Railway does not copy
the sealed `DISCORD_WEBHOOK_URL`, so `discord-notifier` logs a warning and exits.

The deployment uses private networking and creates no public domains or database proxies.

## Services and storage

| Service | Role | Start command |
| --- | --- | --- |
| `postgres` | One PostgreSQL server with the databases of all apps | Railway PostgreSQL |
| `nats` | Persistent JetStream broker | NATS with the repository configuration |
| `collector-business-france` | Collect and publish at minute 12, every two hours UTC | `collector-business-france` |
| `collector-workday` | Collect and publish at minute 32, every two hours UTC | `collector-workday` |
| `discord-notifier` | Read offers and post new ones to Discord | `discord-notifier` |

Every application or broker service uses the repository root as its build context and has an explicit Dockerfile path.
Each application image holds only its runtime and its bundled commands.
Railway creates and mounts the storage of `postgres`.
`postgres` holds one database per app: `collector_business_france`, `collector_workday`,
and `discord`. `discord-notifier` owns `discord`.
NATS stores JetStream data on `nats-jetstream`, mounted at `/data`.
NATS requires its volume mount before starting.
All services run in `europe-west4-drams3a`.

`DISCORD_WEBHOOK_URL` is a sealed variable. Keep the value out of this repository.
Railway provisions the connection variables of `postgres`. Each app builds its `DATABASE_URL`
from them: `PGUSER`, `PGPASSWORD`, the private domain and `PGPORT` of `postgres`, and its own
database. All apps share the superuser credentials. [ADR 0001](adr/0001-service-based-services-with-one-offer-stream.md) explains why.
Each app references only its own NATS password.
The apps connect with Drizzle over postgres.js.
NATS passwords start with `bovie_` so NATS reads them as strings.
Retain an alphabetic prefix when rotating NATS passwords.
Use only letters and digits when rotating `PGPASSWORD`: each `DATABASE_URL` contains it without encoding.

The collectors run `collector-store-migrate --wait-timeout 180` (on Bun) before deployment.
`discord-notifier` runs `discord-store-migrate --wait-timeout 180` (on Node.js).
`collector-workday` requires `WORKDAY_BOARDS`, the JSON list of boards it collects.
Set it on that service; the repository holds no board list.
The Business France collector uses `BUSINESS_FRANCE_API_KEY` when it is set in Railway.
Otherwise it reads the public API key from the official offers page.
After a 401 response, it reads the page again and retries once.
These commands wait for the PostgreSQL server, create the app's database when it is missing,
then apply migrations.
Migration failures stop the deployment and are not retried as connection failures.
Workers retry while their database or broker is starting.
On a new broker, the first collector run creates the `OFFERS` stream.
`discord-notifier` waits for the stream, then creates its consumer.

## Change the infrastructure

Railway does not apply `.railway/railway.ts` on merge. Apply it yourself.

1. Install the tools with `mise install` and `pnpm install`. Use Railway CLI 5.42.1 or newer.
2. Link this checkout once: `railway link --project boVIE --environment production`.
3. Edit `.railway/railway.ts`.
4. Run `railway config plan` and read the plan.
5. If the plan deletes a database server, copy its data first. See "Move data off a database server".
6. Run `railway config apply` and approve the plan.

The file owns every variable of its services: `apply` removes a variable that the file
does not declare. Secrets and other values kept out of the repository use `preserve()`,
which keeps the value set in Railway. Set these values with the Railway CLI or dashboard:
the NATS passwords, `DISCORD_WEBHOOK_URL` (sealed), `WORKDAY_BOARDS`, and the optional
`BUSINESS_FRANCE_API_KEY`.
After `collector-workday` is first created, set `WORKDAY_BOARDS` on it before its first run.

Removing a resource or a variable is destructive. A non-interactive `apply` then also needs
`--confirm-destructive`. Two detached volumes, `postgres-jnxp-volume` and
`mysql-discord-volume-uvDU`, are not in the file; Railway keeps them.

### Switch from `discord-intake` and `discord-sender` to `discord-notifier`

`discord-notifier` replaces both services. It keeps their `discord` database and their
durable consumer, `discord-intake`, so it does not replay the stream. Its migration moves the
sent state from the `deliveries` table to the inbox, then drops `deliveries`. A row that is
still pending at that moment is lost, because its stream message is already acknowledged.
Do the switch in this order:

1. Set `NATS_DISCORD_NOTIFIER_PASSWORD` on `nats`. Use `bovie_` and then letters and digits.
   Do this before the merge: `deploy/nats.conf` reads it, and NATS does not start without it.
2. Merge the change to `main`. Railway redeploys `nats` with the `discord-notifier` account.
   `discord-intake` then cannot log in. `discord-sender` keeps posting pending rows.
3. Check that no Discord message is pending:

   ```sh
   railway ssh --service postgres -- 'psql -U "$PGUSER" -d discord -c "SELECT count(*) FROM deliveries WHERE completed_at IS NULL"'
   ```

   If the count is not 0, wait and check again. A count that stays above 0 means Discord
   rejects the messages: read `railway logs --service discord-sender`.
4. Run `railway config plan`. The plan deletes `discord-intake` and `discord-sender`, creates
   `discord-notifier`, and removes `NATS_DISCORD_INTAKE_PASSWORD` from `nats`.
5. Run `railway config apply`, with `--confirm-destructive` in a non-interactive shell.
6. Set `DISCORD_WEBHOOK_URL` (sealed) on `discord-notifier`. Until then, the service logs a
   warning and exits.
7. Check `railway logs --service discord-notifier --lines 50`.

PR environments are a project setting in the dashboard. Railway IaC cannot set them.

## Updates and checks

Merge to `main` to trigger Railway builds for affected services.
A failed workflow on `main` blocks that commit's deployment.

With the [Railway CLI](https://docs.railway.com/guides/cli) installed and linked to `boVIE`:

```sh
railway status
railway logs --service collector-business-france --lines 50
railway logs --service discord-notifier --lines 50
```

Collectors finish after successful runs. That exit is expected.
`discord-notifier` must stay running in production.
