FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=7860
COPY station.mjs ./
COPY drizzle/ ./drizzle/
COPY public/ ./public/
COPY lib/ ./lib/
EXPOSE 7860
CMD ["node","station.mjs"]
