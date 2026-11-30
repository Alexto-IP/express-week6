FROM node:24-slim

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY app.js index.js ./

ENV NODE_ENV=production
EXPOSE 3000

USER node
CMD ["npm", "start"]
