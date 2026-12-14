-- Store visual Canvas configuration alongside the existing user workflow.
-- Pipelex remains optional; this column is inert for existing workflows.
alter table public.workflows
  add column if not exists flow_config jsonb;
