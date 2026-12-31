# The app's image: static files behind Caddy (ADR 0016, ADR 0023). Build from the repo root:
#   docker build -f apps/dashboard/Dockerfile .
# MODE=practice builds practice mode instead, for the local stack only. The normal image has
# none of its code. Neither image holds keys, settings or secrets.

FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /repo/apps/dashboard
COPY apps/dashboard/package.json apps/dashboard/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY docs/brand /repo/docs/brand
COPY demo /repo/demo
COPY apps/dashboard ./
ARG MODE=production
RUN npm run build -- --mode "$MODE" --outDir /site

FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY apps/dashboard/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /site /site
USER 10001
ENV XDG_CONFIG_HOME=/tmp XDG_DATA_HOME=/tmp
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/"]
