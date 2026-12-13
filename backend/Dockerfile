FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
EXPOSE 3000
# Node 24 runs .ts directly, so there is no build step. Migrate and seed are idempotent.
CMD ["sh", "-c", "npm run db:migrate && npm run db:seed && npm start"]
