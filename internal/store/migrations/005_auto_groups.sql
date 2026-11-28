-- New installations start with the automatic group layout. Without an
-- administrator nobody can have chosen a layout yet; existing dashboards keep
-- their stored settings unchanged.
UPDATE settings SET value=json_set(value,'$.group_columns','auto')
WHERE id=1 AND NOT EXISTS (SELECT 1 FROM users) AND json_type(value,'$.group_columns') IS NULL;
