FROM node:22-alpine
WORKDIR /app
COPY . .
ENV PORT=7777
EXPOSE 7777
CMD ["node", "server.js"]
