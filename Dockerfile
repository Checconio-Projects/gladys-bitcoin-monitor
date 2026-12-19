FROM node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53

ARG GLADYS_INTEGRATION_MANIFEST

RUN apk add --no-cache dumb-init

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY index.js ./
COPY src ./src
COPY gladys-assistant-integration.json ./

COPY scripts/verify-docker-manifest.mjs ./
RUN node verify-docker-manifest.mjs "$GLADYS_INTEGRATION_MANIFEST"

LABEL io.gladysassistant.manifest="$GLADYS_INTEGRATION_MANIFEST"

ENV NODE_ENV=production

RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]

USER node

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "index.js"]
