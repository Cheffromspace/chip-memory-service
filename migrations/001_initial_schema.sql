-- chip-memory-service initial schema
-- PostgreSQL + pgvector

-- Enable vector extension
CREATE EXTENSION IF NOT EXISTS vector;

-- Create memories table
CREATE TABLE IF NOT EXISTS memories (
  id UUID PRIMARY KEY,
  type VARCHAR(20) NOT NULL,
  content TEXT NOT NULL,
  summary TEXT,
  embedding vector(384),

  -- Metadata
  source VARCHAR(50) NOT NULL DEFAULT 'service',
  source_service TEXT,
  session_id TEXT,
  user_id TEXT,
  platform VARCHAR(20),
  display_name TEXT,
  tags TEXT[] NOT NULL DEFAULT '{}',
  emotion VARCHAR(20),
  emotion_intensity FLOAT,

  -- Type-specific data (stored as JSONB)
  stream_metadata JSONB,
  relationship_data JSONB,
  lore_data JSONB,
  episode_data JSONB,
  linked_memory_ids TEXT[] DEFAULT '{}',

  -- Importance and lifecycle
  importance FLOAT NOT NULL DEFAULT 0.5 CHECK (importance >= 0 AND importance <= 1),
  importance_level VARCHAR(20) DEFAULT 'moderate',
  decay_multiplier FLOAT DEFAULT 1.0,
  is_protected BOOLEAN DEFAULT FALSE,
  access_count INTEGER NOT NULL DEFAULT 0,
  last_accessed TIMESTAMPTZ DEFAULT NOW(),

  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ,

  -- Versioning
  version INTEGER DEFAULT 1,
  superseded_by UUID REFERENCES memories(id)
);

-- Indexes for common queries
CREATE INDEX IF NOT EXISTS idx_memories_type ON memories(type);
CREATE INDEX IF NOT EXISTS idx_memories_user_id ON memories(user_id);
CREATE INDEX IF NOT EXISTS idx_memories_session_id ON memories(session_id);
CREATE INDEX IF NOT EXISTS idx_memories_importance ON memories(importance DESC);
CREATE INDEX IF NOT EXISTS idx_memories_created_at ON memories(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memories_last_accessed ON memories(last_accessed DESC);
CREATE INDEX IF NOT EXISTS idx_memories_tags ON memories USING GIN(tags);
CREATE INDEX IF NOT EXISTS idx_memories_is_protected ON memories(is_protected);
CREATE INDEX IF NOT EXISTS idx_memories_expires_at ON memories(expires_at) WHERE expires_at IS NOT NULL;

-- Vector similarity index (IVFFlat for good balance of speed/accuracy)
-- Note: This index works best with at least 100 rows of data
CREATE INDEX IF NOT EXISTS idx_memories_embedding ON memories
  USING ivfflat (embedding vector_cosine_ops)
  WITH (lists = 100);

-- Updated timestamp trigger
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS memories_updated_at ON memories;
CREATE TRIGGER memories_updated_at
  BEFORE UPDATE ON memories
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

-- Access tracking trigger (update last_accessed on SELECT)
-- Note: This is optional and can impact read performance
-- Uncomment if you want automatic access tracking

-- CREATE OR REPLACE FUNCTION update_last_accessed()
-- RETURNS TRIGGER AS $$
-- BEGIN
--   UPDATE memories SET last_accessed = NOW(), access_count = access_count + 1
--   WHERE id = NEW.id;
--   RETURN NEW;
-- END;
-- $$ LANGUAGE plpgsql;

-- Helpful views

-- Active memories (not superseded, not expired)
CREATE OR REPLACE VIEW active_memories AS
SELECT * FROM memories
WHERE superseded_by IS NULL
  AND (expires_at IS NULL OR expires_at > NOW());

-- Decayable memories (can be decayed)
CREATE OR REPLACE VIEW decayable_memories AS
SELECT * FROM memories
WHERE is_protected = FALSE
  AND decay_multiplier > 0
  AND importance > 0.05
  AND superseded_by IS NULL;

-- Memory statistics by type
CREATE OR REPLACE VIEW memory_stats AS
SELECT
  type,
  COUNT(*) as total_count,
  AVG(importance) as avg_importance,
  SUM(access_count) as total_accesses,
  COUNT(*) FILTER (WHERE is_protected) as protected_count,
  MIN(created_at) as oldest_memory,
  MAX(created_at) as newest_memory
FROM memories
WHERE superseded_by IS NULL
GROUP BY type;

-- Grant permissions (adjust as needed)
-- GRANT SELECT, INSERT, UPDATE, DELETE ON memories TO chip_memory_user;
-- GRANT SELECT ON active_memories, decayable_memories, memory_stats TO chip_memory_user;
