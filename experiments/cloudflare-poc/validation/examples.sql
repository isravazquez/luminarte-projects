INSERT INTO projects(id,slug) VALUES ('ar-lit','ar-lit'),('ar-plain','ar-plain')
ON CONFLICT(id) DO NOTHING;
INSERT INTO project_revisions(id,project_id,state,name,description) VALUES
  ('ar-lit','ar-lit','published','AR · lit','160 × 85 × 16 cm · Prueba sintética'),
  ('ar-plain','ar-plain','published','AR · plain','160 × 85 × 16 cm · Prueba sintética')
ON CONFLICT(id) DO NOTHING;
INSERT INTO revision_assets(revision_id,kind,position,storage_key) VALUES
  ('ar-lit','model',0,'/examples/lit.glb'),
  ('ar-lit','video',0,'/examples/test.mp4'),
  ('ar-plain','model',0,'/examples/plain.glb')
ON CONFLICT(revision_id,kind,position) DO NOTHING;
