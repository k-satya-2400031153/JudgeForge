FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine
# docker-cli talks to the host daemon through the mounted /var/run/docker.sock.
RUN apk add --no-cache docker-cli
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json* ./
RUN npm install --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
EXPOSE 9101
# Runs as root inside its own container only to reach the docker socket; the
# untrusted user code never runs here, only in the locked-down sandbox containers.
CMD ["node", "dist/index.js"]
