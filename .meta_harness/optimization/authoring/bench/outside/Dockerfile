# Where an agent of another vendor writes an extension: a shell, git and Node.js, and no file of omne.
FROM node:24-slim
RUN apt-get update && apt-get install -y --no-install-recommends git python3 curl ca-certificates ripgrep && rm -rf /var/lib/apt/lists/*
COPY omne.mjs /usr/local/bin/omne
RUN chmod 755 /usr/local/bin/omne
