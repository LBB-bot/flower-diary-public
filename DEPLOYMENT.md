# Flower Diary Public Deployment

This is the public, clean version of Flower Diary. It does not include the private `.access-store.json` data file, so it does not contain existing users, photos, check-ins, plants, or friend relationships.

## Start Commands

- Install command: `npm install`
- Start command: `npm start`
- Health check: open `/`
- Admin page: `/admin.html`

## Required Environment Variables

Set these on the deployment platform:

- `FLOWER_ADMIN_PASSWORD=change-this-to-your-own-strong-password`
- `FLOWER_DATA_DIR=/var/data`

On Railway, a Volume mount path can also be detected from `RAILWAY_VOLUME_MOUNT_PATH`.

## Persistent Storage

Enable persistent storage before using the site long term.

Render:

1. Create a Web Service.
2. Add a Persistent Disk.
3. Set the disk mount path to `/var/data`.
4. Set `FLOWER_DATA_DIR=/var/data`.
5. Set `FLOWER_ADMIN_PASSWORD` to your own private admin password.

Railway:

1. Create a Project from this repository.
2. Add a Volume to the service.
3. Set `FLOWER_ADMIN_PASSWORD` to your own private admin password.
4. Use `npm start` as the start command.

## Privacy Notes

- Do not commit `.access-store.json` to this public repository.
- The public deployment starts with an empty data store.
- Photos and check-ins created after deployment are stored on the server, so persistent storage is required.
- Anyone with the deployed website URL can request access. The admin must approve requests from `/admin.html`.
