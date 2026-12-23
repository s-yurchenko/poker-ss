export const initialSchema = `
CREATE TABLE app_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    sound_enabled INTEGER NOT NULL CHECK (sound_enabled IN (0, 1)),
    volume_percent INTEGER NOT NULL CHECK (volume_percent BETWEEN 0 AND 100)
) STRICT;

INSERT INTO app_settings (id, sound_enabled, volume_percent)
VALUES (1, 1, 100);

CREATE TABLE templates (
    id TEXT PRIMARY KEY CHECK (length(id) > 0),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    rules_json TEXT NOT NULL CHECK (
        json_valid(rules_json)
        AND json_type(rules_json) IS 'object'
        AND json_type(rules_json, '$.schemaVersion') IS 'integer'
        AND json_extract(rules_json, '$.schemaVersion') = 1
    ),
    created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= created_at_ms)
) STRICT;

CREATE TABLE games (
    id TEXT PRIMARY KEY CHECK (length(id) > 0),
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    phase TEXT NOT NULL CHECK (
        phase IN ('draft', 'playing', 'between_stages', 'settlement', 'completed')
    ),
    revision INTEGER NOT NULL CHECK (revision >= 0),
    initial_rules_json TEXT NOT NULL CHECK (
        json_valid(initial_rules_json)
        AND json_type(initial_rules_json) IS 'object'
        AND json_type(initial_rules_json, '$.schemaVersion') IS 'integer'
        AND json_extract(initial_rules_json, '$.schemaVersion') = 1
    ),
    state_json TEXT NOT NULL CHECK (
        json_valid(state_json)
        AND json_type(state_json) IS 'object'
        AND json_type(state_json, '$.schemaVersion') IS 'integer'
        AND json_extract(state_json, '$.schemaVersion') = 1
    ),
    created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= created_at_ms),
    started_at_ms INTEGER CHECK (started_at_ms BETWEEN created_at_ms AND updated_at_ms),
    completed_at_ms INTEGER CHECK (completed_at_ms BETWEEN started_at_ms AND updated_at_ms),
    CHECK ((phase = 'draft') = (started_at_ms IS NULL)),
    CHECK ((phase = 'completed') = (completed_at_ms IS NOT NULL))
) STRICT;

CREATE UNIQUE INDEX games_one_unfinished
    ON games ((1)) WHERE phase <> 'completed';

CREATE INDEX games_history_date
    ON games (started_at_ms DESC, id) WHERE phase = 'completed';

CREATE TRIGGER games_keep_initial_rules
BEFORE UPDATE OF initial_rules_json ON games
WHEN NEW.initial_rules_json IS NOT OLD.initial_rules_json
BEGIN
    SELECT RAISE(ABORT, 'Initial rules are immutable');
END;

CREATE TRIGGER games_keep_completed
BEFORE UPDATE ON games
WHEN OLD.phase = 'completed'
BEGIN
    SELECT RAISE(ABORT, 'Completed game is read-only');
END;

CREATE TABLE command_receipts (
    game_id TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
    command_id TEXT NOT NULL CHECK (length(command_id) > 0),
    request_json TEXT NOT NULL CHECK (
        json_valid(request_json) AND json_type(request_json) IS 'object'
    ),
    response_json TEXT NOT NULL CHECK (
        json_valid(response_json) AND json_type(response_json) IS 'object'
    ),
    resulting_revision INTEGER NOT NULL CHECK (resulting_revision >= 0),
    created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
    PRIMARY KEY (game_id, command_id)
) STRICT;

PRAGMA user_version = 1;
`
