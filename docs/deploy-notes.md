# Deploying Adlouni on the server

How production is laid out and how a release goes out without touching the other apps on the same machine. Written after the 15 Dec 2026 deployment.

## Layout

| Part | Where |
|---|---|
| Code (git clone of `main`) | `/var/www/adlouni` |
| API | PM2 process `adlouni-api` (cwd `/var/www/adlouni/apps/api`, runs the TypeScript source with `tsx`, port 4310, settings in `apps/api/.env`) |
| Store and dashboard | built files in `apps/store/dist` and `apps/admin/dist`, served by nginx; every other path goes to the API |
| Uploads | `/var/www/adlouni-data/uploads` (outside the code folder) |
| Database | MySQL on the same server, database `adlouni`, accounts `adlouni_api`, `adlouni_migrator`, … |
| nginx | `/etc/nginx/sites-available/adlounistores.com` (store and `admin.` dashboard) |
| Other apps on the machine | PM2 and Docker apps with their own folders and ports; never restart or reload them |

## nginx must serve the store's static folders

The API does not serve files from `dist`. nginx has to, with `try_files`, for everything the build copies from `apps/store/public/`:

```
location ~ ^/(early\.js|favicon-32\.png|favicon\.svg|apple-touch-icon\.png)$ { try_files $uri =404; expires 1h; }
location ~ ^/(brand|video)/ { try_files $uri =404; expires 1h; }
```

The About page's photos and film live in `/brand/` and `/video/`. Without the second rule they answer 404.

## A release, step by step

1. **Back up** the database (`mysqldump --single-transaction adlouni`) and `/var/www/adlouni-data`, and note `git rev-parse HEAD`. Keep them in `/root/backups/`.
2. **Stage a copy** while the live site keeps running: `cp -a /var/www/adlouni /var/www/adlouni-next`, then in it `git fetch && git merge --ff-only origin/main`, `npm ci`, and build `apps/store` and `apps/admin` (`npm run build` in each; the store build also checks the bundle budget and that `early.js` lists only real files). Use `nice -n 15`.
3. **Rehearse the migrations** on a throwaway copy of the dump (`CREATE DATABASE adlouni_migtest`, load the dump, run the new `db/migrations/*.sql`, drop it).
4. **Migrate the live database** from the staged copy: `cd apps/api && node --env-file=.env --import tsx src/db/migrate.ts`. Migrations are additive, so the old code keeps working.
5. **Grants:** apply only the lines that changed in `db/roles.sql` (as MySQL root over the socket). Never re-run the whole file on a shared server.
6. **Smoke-test the new build** on a spare port with the jobs off (`PORT=4311 JOBS_ENABLED=false STORE_INDEX_HTML=… STORE_SSR_ENTRY=…` pointing into the staged copy) and stop that process afterwards.
7. **Switch:** `mv adlouni adlouni-prev && mv adlouni-next adlouni`, then `pm2 restart adlouni-api` (nothing else). Check the health endpoint and the store and dashboard through nginx. If anything fails: move the folders back and restart.
8. **Compare the whole server** before and after (all sites, PM2 apps, containers): only `adlouni-api`'s restart count should differ.
9. Keep `adlouni-prev` and the backup until the release has run cleanly for a few days.

## Rolling back

```
mv /var/www/adlouni /var/www/adlouni-failed && mv /var/www/adlouni-prev /var/www/adlouni && pm2 restart adlouni-api
```

The new migrations only add columns and one table, so the old code runs on the new schema. To go back to the old data as well, restore the dump from step 1.

## After the first release of the home page editor

Run `npm run db:seed:home-media` once on the server (from `apps/api`): it uploads the banner film and the brand photos into the uploads folder and adds the "Dressed by family." slide. It skips anything already there.
