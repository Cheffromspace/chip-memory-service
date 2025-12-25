# Use Debian-based image (not Alpine) for ONNX Runtime compatibility
# @xenova/transformers requires glibc-based system for native modules
FROM node:20-slim

WORKDIR /app

# Install dependencies for native modules and PostgreSQL client
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Copy package files
COPY package*.json ./

# Install dependencies (including dev dependencies for build)
RUN npm ci

# Copy source
COPY . .

# Build TypeScript
RUN npm run build

# Remove dev dependencies
RUN npm prune --production

# Create cache directory for transformers models
RUN mkdir -p /app/.cache/huggingface && \
    chmod -R 755 /app/.cache

# Create non-root user
RUN groupadd --gid 1001 nodejs && \
    useradd --uid 1001 --gid nodejs --shell /bin/bash nodejs && \
    chown -R nodejs:nodejs /app

USER nodejs

# Set environment variables for model caching
ENV XDG_CACHE_HOME=/app/.cache
ENV HF_HOME=/app/.cache/huggingface

# Health check port (reserved for future use)
# EXPOSE 3000

CMD ["node", "dist/index.js"]
