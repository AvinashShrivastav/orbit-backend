#!/bin/sh
# Runs once, on the first start of an empty Postgres volume.
set -e
psql -v ON_ERROR_STOP=1 -U postgres <<SQL
CREATE ROLE postiz  LOGIN PASSWORD '${APP_DB_PASSWORD}';
CREATE ROLE kutt    LOGIN PASSWORD '${KUTT_DB_PASSWORD}';
CREATE ROLE temporal LOGIN CREATEDB PASSWORD '${TEMPORAL_DB_PASSWORD}';
CREATE DATABASE "postiz-db" OWNER postiz;
CREATE DATABASE kutt OWNER kutt;
CREATE DATABASE temporal OWNER temporal;
CREATE DATABASE temporal_visibility OWNER temporal;
SQL
