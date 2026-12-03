# One image for both the web app and the background worker.
#   web:    docker run ... deep-cluster            (default: next start)
#   worker: docker run ... deep-cluster npm run worker
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
# Build-time placeholders: next build loads route modules that read these. Nothing connects during the build,
# and this stage's ENV does not carry into the run stage; real values come from the host at runtime.
ENV NEXT_TELEMETRY_DISABLED=1 \
    DATABASE_URL_OWNER=postgres://build:build@127.0.0.1:1/build \
    DATABASE_URL=postgres://build:build@127.0.0.1:1/build \
    BETTER_AUTH_SECRET=build-time-placeholder-not-used-at-runtime
RUN npm run build

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app ./
EXPOSE 3000
CMD ["sh", "-c", "npm run db:bootstrap && npm run db:migrate && npx next start -p ${PORT:-3000}"]
