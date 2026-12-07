CREATE TABLE IF NOT EXISTS private_article_space_owners(owner TEXT PRIMARY KEY);

CREATE TRIGGER IF NOT EXISTS private_article_space_fence_INSERT
BEFORE INSERT ON private_article_drafts
WHEN EXISTS(SELECT 1 FROM private_article_space_owners WHERE owner=NEW.owner)
BEGIN SELECT RAISE(ABORT,'ArticleDraftsInSpace'); END;

CREATE TRIGGER IF NOT EXISTS private_article_space_fence_UPDATE
BEFORE UPDATE ON private_article_drafts
WHEN EXISTS(SELECT 1 FROM private_article_space_owners WHERE owner=OLD.owner)
BEGIN SELECT RAISE(ABORT,'ArticleDraftsInSpace'); END;

CREATE TRIGGER IF NOT EXISTS private_article_space_fence_DELETE
BEFORE DELETE ON private_article_drafts
WHEN EXISTS(SELECT 1 FROM private_article_space_owners WHERE owner=OLD.owner)
BEGIN SELECT RAISE(ABORT,'ArticleDraftsInSpace'); END;
