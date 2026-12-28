-- The page of a link with several files ends with "Send your own files like this". A plan can leave
-- that out for its workspaces.
ALTER TABLE plan ADD COLUMN hide_invitation boolean NOT NULL DEFAULT false;
