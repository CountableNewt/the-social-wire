package edge

import (
	_ "embed"
	"strings"
)

// Exact historically published Web literals; new authorization requests omit these.
//
//go:embed legacy_web_scopes.txt
var historicalWebScopes string

var historicalWebScopeDeclaration = strings.Join(strings.Fields(historicalWebScopes), " ")

// webRequestScopes mirrors the current feature catalog in atprotoOAuthScopes.ts.
// Published metadata additionally retains the previous literal connection grant.
const webRequestScopes = "repo:app.thesocialwire.readState?action=create&action=update&action=delete " +
	"repo:app.thesocialwire.readStateChunk?action=create&action=update&action=delete " +
	"space:app.thesocialwire.personal?manage=create space:app.thesocialwire.personal?collection=at.skej.schedule&collection=community.lexicon.calendar.event&collection=app.thesocialwire.scheduleRevision space:app.thesocialwire.personal?collection=app.thesocialwire.articleDraftHead&collection=app.thesocialwire.articleDraftRevision&collection=app.thesocialwire.articleDraftChunk&collection=app.thesocialwire.entryReadState&collection=com.thesocialwire.entryReadState&collection=com.thesocialwire.preferences " +
	"atproto " +
	"repo:app.thesocialwire.actor?action=create&action=update " +
	"repo:app.thesocialwire.articleDraftHead?action=delete " +
	"repo:app.thesocialwire.articleDraftRevision?action=delete " +
	"repo:app.thesocialwire.articleDraftChunk?action=delete " +
	"repo:app.thesocialwire.readStateJournal?action=delete " +
	"repo:app.thesocialwire.readStateJournalShard?action=delete " +
	"repo:app.thesocialwire.entryReadState?action=delete " +
	"repo:com.thesocialwire.entryReadState?action=delete " +
	"repo:com.thesocialwire.preferences?action=delete " +
	"repo:app.thesocialwire.scheduleRevision?action=delete " +
	"repo:app.thesocialwire.folder?action=create&action=update&action=delete " +
	"repo:app.thesocialwire.publicationPrefs?action=create&action=update&action=delete " +
	"repo:app.thesocialwire.preferences?action=create&action=update&action=delete " +
	"repo:app.thesocialwire.liveEvent?action=create&action=update " +
	"repo:site.standard.document?action=create&action=update&action=delete " +
	"repo:app.offprint.document.article?action=create&action=update&action=delete " +
	"repo:blog.pckt.document?action=create&action=update " +
	"blob:text/markdown " +
	"blob:application/json " +
	"repo:place.stream.key?action=create " +
	"repo:place.stream.livestream?action=create&action=update " +
	"repo:place.stream.chat.message?action=create " +
	"rpc:app.bsky.actor.getProfile?aud=* " +
	"rpc:app.bsky.bookmark.getBookmarks?aud=* " +
	"rpc:app.bsky.bookmark.createBookmark?aud=* " +
	"rpc:app.bsky.bookmark.deleteBookmark?aud=* " +
	"rpc:app.bsky.feed.searchPosts?aud=* " +
	"rpc:app.bsky.actor.searchActors?aud=* " +
	"rpc:app.bsky.actor.getSuggestions?aud=* " +
	"rpc:app.bsky.notification.listNotifications?aud=* " +
	"rpc:app.bsky.notification.getUnreadCount?aud=* " +
	"rpc:app.bsky.notification.updateSeen?aud=* " +
	"rpc:app.bsky.feed.getPosts?aud=* " +
	"rpc:app.bsky.graph.getLists?aud=* " +
	"rpc:app.bsky.actor.putPreferences?aud=* " +
	"rpc:app.bsky.feed.getSuggestedFeeds?aud=* " +
	"rpc:app.bsky.unspecced.getPopularFeedGenerators?aud=* " +
	"rpc:app.bsky.feed.getPostThread?aud=* " +
	"rpc:app.bsky.feed.getQuotes?aud=* " +
	"rpc:app.bsky.feed.getAuthorFeed?aud=* " +
	"rpc:app.bsky.feed.getActorLikes?aud=* " +
	"rpc:app.bsky.feed.getTimeline?aud=* " +
	"rpc:app.bsky.feed.getFeed?aud=* " +
	"rpc:app.bsky.feed.getFeedSkeleton?aud=* " +
	"rpc:app.bsky.feed.getFeedGenerators?aud=* " +
	"rpc:app.bsky.feed.getListFeed?aud=* " +
	"rpc:app.bsky.labeler.getServices?aud=* " +
	"rpc:app.bsky.feed.getFeedGenerator?aud=* " +
	"rpc:app.bsky.feed.searchFeedGenerators?aud=* " +
	"rpc:app.bsky.graph.getFollows?aud=* " +
	"rpc:app.bsky.graph.getActorStarterPacks?aud=* " +
	"rpc:app.bsky.unspecced.getTrends?aud=* " +
	"rpc:app.bsky.draft.createDraft?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.draft.getDrafts?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.draft.updateDraft?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.draft.deleteDraft?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:chat.bsky.convo.listConvos?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.getMessages?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.getConvoForMembers?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.sendMessage?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.addReaction?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.removeReaction?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.updateRead?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.deleteMessageForSelf?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.muteConvo?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.unmuteConvo?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.acceptConvo?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.leaveConvo?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:chat.bsky.convo.getConvo?aud=did:web:api.bsky.chat%23bsky_chat " +
	"rpc:com.atproto.moderation.createReport?aud=did:plc:ar7c4by46qjdydhdevvrndac%23atproto_labeler " +
	"rpc:app.bsky.actor.getPreferences?aud=* " +
	"rpc:app.bsky.graph.getBlocks?aud=* " +
	"rpc:app.bsky.graph.getMutes?aud=* " +
	"rpc:app.bsky.graph.getListMutes?aud=* " +
	"rpc:app.bsky.graph.getListBlocks?aud=* " +
	"rpc:app.bsky.graph.getList?aud=* " +
	"rpc:app.bsky.graph.muteActor?aud=* " +
	"rpc:app.bsky.graph.unmuteActor?aud=* " +
	"rpc:app.bsky.graph.muteThread?aud=* " +
	"rpc:app.bsky.graph.unmuteThread?aud=* " +
	"repo:app.bsky.actor.profile?action=create&action=update " +
	"repo:app.bsky.feed.post?action=create&action=delete " +
	"repo:app.bsky.graph.list?action=create&action=update&action=delete " +
	"repo:app.bsky.graph.listitem?action=create&action=delete " +
	"repo:app.bsky.feed.like?action=create&action=delete " +
	"repo:app.bsky.feed.repost?action=create&action=delete " +
	"repo:app.bsky.graph.block?action=create&action=delete " +
	"repo:app.bsky.graph.follow?action=create&action=delete " +
	"repo:community.lexicon.calendar.rsvp?action=create&action=update&action=delete " +
	"space:link.latr.personal?manage=create&collection=community.lexicon.bookmarks.bookmark&collection=link.latr.bookmarks.metadata&collection=link.latr.actor.preferences " +
	"repo:community.lexicon.bookmarks.bookmark?action=create&action=update&action=delete " +
	"include:link.latr.authFull " +
	"repo:link.latr.saved.external?action=delete " +
	"repo:link.latr.saved.item?action=delete " +
	"repo:com.latr.saved.external?action=delete " +
	"repo:com.latr.saved.item?action=delete " +
	"repo:network.cosmik.card?action=create&action=update " +
	"repo:network.cosmik.collectionLink?action=create&action=delete " +
	"repo:network.cosmik.collectionLinkRemoval?action=create " +
	"repo:network.cosmik.connection?action=create&action=update&action=delete " +
	"include:site.standard.authSocial " +
	"repo:app.skyreader.feed.subscription?action=create&action=update&action=delete " +
	"space:app.skyreader.space.subscriptions?skey=self&collection=app.skyreader.feed.subscription&action=read&action=create&action=update&action=delete&manage=create " +
	"repo:site.standard.graph.subscription?action=create&action=delete " +
	"repo:app.standard-reader.listSave?action=create&action=update&action=delete " +
	"repo:app.standard-reader.list?action=create&action=delete " +
	"repo:app.userinput.discussion?action=create " +
	"repo:app.userinput.upvote?action=create&action=update " +
	"blob:image/* " +
	"blob:video/mp4 " +
	"rpc:com.atproto.repo.uploadBlob?aud=* " +
	"rpc:app.bsky.video.getUploadLimits?aud=* " +
	"space:app.thesocialwire.personal?collection=app.thesocialwire.podcast.subscription&collection=app.thesocialwire.podcast.progress&collection=app.thesocialwire.podcast.settings " +
	"repo:app.thesocialwire.podcast.clip?action=create&action=update&action=delete " +
	"blob:audio/*"

// Exact pre-Spaces reader literals must remain declared for existing-grant unions.
const legacyReaderScopes = "repo:app.thesocialwire.readState?action=create&action=update " +
	"repo:app.thesocialwire.preferences?action=create&action=update"

// Previously published Bluesky-AppView-bound RPC grants retained for existing-session upgrades.
const legacyAppViewBoundRpcScopes = "rpc:app.bsky.actor.getProfile?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.bookmark.getBookmarks?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.bookmark.createBookmark?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.bookmark.deleteBookmark?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.searchPosts?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.actor.searchActors?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.actor.getSuggestions?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.notification.listNotifications?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.notification.getUnreadCount?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.notification.updateSeen?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getPosts?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.graph.getLists?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.actor.putPreferences?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getSuggestedFeeds?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.unspecced.getPopularFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getPostThread?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getQuotes?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getAuthorFeed?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getActorLikes?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getTimeline?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getFeed?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getFeedSkeleton?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getListFeed?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.labeler.getServices?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.getFeedGenerator?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.feed.searchFeedGenerators?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.graph.getFollows?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.graph.getActorStarterPacks?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.unspecced.getTrends?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.actor.getPreferences?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.graph.getBlocks?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.graph.getMutes?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.graph.getListMutes?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.graph.getListBlocks?aud=did:web:api.bsky.app%23bsky_appview " +
	"rpc:app.bsky.graph.getList?aud=did:web:api.bsky.app%23bsky_appview"

// Retain previous published Web grants for existing-session upgrades.
var webScopes = func() string {
	scopes := webRequestScopes + " repo:app.bsky.feed.post?action=create " + legacyReaderScopes + " " + historicalWebScopeDeclaration + " " +
		legacyAppViewBoundRpcScopes + " " +
		"repo:app.bsky.graph.follow?action=create " +
		"repo:network.cosmik.connection?action=create&action=update " +
		"rpc:at.skej.actor.getSession?aud=did:web:api.skej.at%23skej_scheduler " +
		"rpc:at.skej.schedule.create?aud=did:web:api.skej.at%23skej_scheduler " +
		"rpc:at.skej.schedule.list?aud=did:web:api.skej.at%23skej_scheduler " +
		"rpc:at.skej.schedule.update?aud=did:web:api.skej.at%23skej_scheduler " +
		"rpc:at.skej.schedule.cancel?aud=did:web:api.skej.at%23skej_scheduler " +
		"repo:org.tangled.feed.star?action=create&action=delete " +
		"repo:dev.knotless.star?action=create&action=delete"

	seen := map[string]bool{}
	result := []string{}
	for _, scope := range strings.Fields(scopes) {
		if !seen[scope] {
			seen[scope] = true
			result = append(result, scope)
		}
	}
	return strings.Join(result, " ")
}()
