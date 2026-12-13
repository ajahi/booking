FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
EXPOSE 3000
# Node 24 runs .ts directly, so there is no build step.
# Default command migrates and seeds once and then starts the API (fine for one container). With several API
# containers, docker-compose.yml runs the migrate step in a separate one-shot service instead.
CMD ["sh", "-c", "npm run db:migrate && npm run db:seed && npm start"]
