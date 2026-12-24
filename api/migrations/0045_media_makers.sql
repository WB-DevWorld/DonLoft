-- DonLoft's own makers for clips, audio and page previews (api/src/makers.ts). Audio has no
-- picture, so a size's width and height may be empty.
INSERT INTO media_profile (name, kind, description) VALUES
  ('clip', 'clip', 'MP4 (H.264, AAC) at 480p and 720p, for videos up to two minutes'),
  ('poster', 'poster', 'One frame of a video, WebP up to 720 pixels wide'),
  ('voice', 'audio', 'AAC at 48 kbit/s, mono, in M4A'),
  ('page', 'document', 'The first page of a PDF, WebP at 720 and 1080 pixels wide')
ON CONFLICT (name) DO NOTHING;
ALTER TABLE rendition ALTER COLUMN width DROP NOT NULL;
ALTER TABLE rendition ALTER COLUMN height DROP NOT NULL;
ALTER TABLE rendition ADD CONSTRAINT rendition_picture_or_sound CHECK ((width IS NULL) = (height IS NULL));
