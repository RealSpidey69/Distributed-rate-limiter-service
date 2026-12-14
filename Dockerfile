FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node --from=build /app/node_modules node_modules
COPY --chown=node:node --from=build /app/dist/src dist/src
COPY --chown=node:node --from=build /app/dist/public dist/public
USER node
EXPOSE 3000
CMD ["node","dist/src/server.js"]
