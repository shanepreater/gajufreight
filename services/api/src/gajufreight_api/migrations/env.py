"""Runs the migrations on the connection ``admin.migrate`` opened."""

from alembic import context

from gajufreight_api.companies import METADATA

context.configure(
    connection=context.config.attributes["connection"],
    target_metadata=METADATA,
    version_table_schema=METADATA.schema,
)
with context.begin_transaction():
    context.run_migrations()
