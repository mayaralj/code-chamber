FROM node:24-alpine

# Docker CLI is required to spawn and manage ephemeral sandbox containers via the host Docker socket
RUN apk add --no-cache docker-cli

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

ENV NODE_ENV=production
ENV HOST=0.0.0.0

CMD ["node", "index.js"]
