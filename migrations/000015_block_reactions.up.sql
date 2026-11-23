-- A partner's reaction to one of your finished blocks: one per person per block, replaceable.
CREATE TABLE IF NOT EXISTS block_reactions (
    block_id BIGINT NOT NULL REFERENCES blocks(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji VARCHAR(10) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (block_id, user_id),
    CONSTRAINT chk_block_reactions_emoji CHECK (emoji IN ('clap', 'fire', 'muscle', 'heart'))
);
