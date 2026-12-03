# One image for both the web app and the background worker.
#   web:    docker run ... deep-cluster            (default: next start)
#   worker: docker run ... deep-cluster npm run worker
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app ./
EXPOSE 3000
CMD ["sh", "-c", "npm run db:bootstrap && npm run db:migrate && npx next start -p ${PORT:-3000}"]
