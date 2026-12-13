FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:alpine
ENV EDGE_CACHE_OFF=0
COPY nginx-main.conf /etc/nginx/nginx.conf
# Files in /etc/nginx/templates are turned into conf.d/*.conf at start, with ${ENV_VARS} filled in.
COPY default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
