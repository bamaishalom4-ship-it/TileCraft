-- ============================================================================
-- TileCraft Migration 007: Dedicated 256px WebP Community Thumbnails
-- Stores a lightweight sibling thumbnail URL beside each original puzzle image
-- so Community Picks, Photos Community list, and Marketplace cards never load
-- full-resolution 1024px originals.
-- Safe to run multiple times (idempotent).
-- ============================================================================

alter table public.puzzles
  add column if not exists thumbnail_url text;
