"use client";

import { useEffect, useId, useRef, useState, type ComponentProps } from "react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import { editableProfileImageUrl, loadEditableProfile, saveEditableProfile, type EditableProfileSnapshot } from "@/lib/profileEditing";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ProfileImageField } from "./ProfileImageField";

export type ProfileEditSavedResult = {
  snapshot: EditableProfileSnapshot;
  displayName: string;
  description: string;
  avatar: File | null | undefined;
  banner: File | null | undefined;
  avatarUrl?: string;
  bannerUrl?: string;
  assertCurrent: () => void;
};

export type ProfileEditorDialogProps = {
  did?: string;
  getOAuthSession: () => OAuthSession | null;
  assertCurrent?: () => void;
  currentAvatarUrl?: string;
  currentBannerUrl?: string;
  description?: string;
  triggerSize?: ComponentProps<typeof Button>["size"];
  triggerDisabled?: boolean;
  missingSessionMessage?: string;
  accountChangedMessage?: string;
  onOpenChange?: (open: boolean) => void;
  onSaved: (result: ProfileEditSavedResult) => Promise<void> | void;
};

const DEFAULT_DESCRIPTION = "Update your public Bluesky profile.";
const DEFAULT_MISSING_SESSION = "Please Log In Again to Edit Your Profile.";
const DEFAULT_ACCOUNT_CHANGED = "Your Account Changed. Reopen the Profile Editor.";

export function ProfileEditorDialog({
  did,
  getOAuthSession,
  assertCurrent,
  currentAvatarUrl,
  currentBannerUrl,
  description = DEFAULT_DESCRIPTION,
  triggerSize,
  triggerDisabled = false,
  missingSessionMessage = DEFAULT_MISSING_SESSION,
  accountChangedMessage = DEFAULT_ACCOUNT_CHANGED,
  onOpenChange,
  onSaved,
}: ProfileEditorDialogProps) {
  const nameId = useId();
  const bioId = useId();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<EditableProfileSnapshot>();
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [avatar, setAvatar] = useState<File | null>();
  const [banner, setBanner] = useState<File | null>();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const current = useRef({ did, getOAuthSession, assertCurrent, onOpenChange, onSaved });
  useEffect(() => {
    current.current = { did, getOAuthSession, assertCurrent, onOpenChange, onSaved };
  }, [did, getOAuthSession, assertCurrent, onOpenChange, onSaved]);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function load() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true); setSnapshot(undefined); setError(undefined);
    setDisplayName(""); setBio(""); setAvatar(undefined); setBanner(undefined);
    try {
      const oauth = current.current.getOAuthSession();
      const expectedDid = current.current.did;
      if (!oauth || !expectedDid || oauth.did !== expectedDid) throw new Error(missingSessionMessage);
      current.current.assertCurrent?.();
      const result = await loadEditableProfile(oauth, controller.signal);
      controller.signal.throwIfAborted();
      if (oauth.did !== current.current.did || current.current.getOAuthSession() !== oauth) throw new Error(accountChangedMessage);
      current.current.assertCurrent?.();
      setSnapshot(result);
      setDisplayName(typeof result.record.displayName === "string" ? result.record.displayName : "");
      setBio(typeof result.record.description === "string" ? result.record.description : "");
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could Not Load Your Profile.");
    } finally { if (!controller.signal.aborted) setLoading(false); }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!snapshot || saving) return;
    const oauth = current.current.getOAuthSession();
    const expectedDid = current.current.did;
    if (!oauth || !expectedDid || oauth.did !== expectedDid) { setError(missingSessionMessage); return; }
    const controller = new AbortController();
    request.current?.abort(); request.current = controller;
    const assertStillCurrent = () => {
      controller.signal.throwIfAborted();
      if (current.current.did !== expectedDid || current.current.getOAuthSession() !== oauth) throw new Error(accountChangedMessage);
      current.current.assertCurrent?.();
    };
    setSaving(true); setError(undefined);
    try {
      assertStillCurrent();
      const result = await saveEditableProfile({
        session: oauth,
        expectedDid,
        snapshot,
        displayName,
        description: bio,
        avatar,
        banner,
        assertCurrent: assertStillCurrent,
        signal: controller.signal,
      });
      assertStillCurrent();
      const [avatarUrl, bannerUrl] = await Promise.all([
        avatar ? editableProfileImageUrl(oauth, result.record.avatar).catch(() => undefined) : undefined,
        banner ? editableProfileImageUrl(oauth, result.record.banner).catch(() => undefined) : undefined,
      ]);
      assertStillCurrent();
      await current.current.onSaved({
        snapshot: result,
        displayName,
        description: bio,
        avatar,
        banner,
        avatarUrl,
        bannerUrl,
        assertCurrent: assertStillCurrent,
      });
      assertStillCurrent();
      setOpen(false);
      current.current.onOpenChange?.(false);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could Not Save Your Profile.");
    } finally { if (!controller.signal.aborted) setSaving(false); }
  }

  return <Dialog open={open} onOpenChange={next => {
    if (saving) return;
    setOpen(next);
    current.current.onOpenChange?.(next);
    if (next) void load(); else request.current?.abort();
  }}>
    <DialogTrigger render={<Button variant="outline" size={triggerSize} />} disabled={!did || triggerDisabled}>Edit Profile</DialogTrigger>
    <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto" showCloseButton={!saving}>
      <DialogHeader><DialogTitle>Edit Profile</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      {loading ? <p role="status">Loading Profile…</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      {!loading && !snapshot ? <Button variant="outline" onClick={() => void load()}>Retry Profile</Button> : null}
      {snapshot ? <form onSubmit={event => void save(event)} className="min-w-0 space-y-4">
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          <div className="space-y-1"><label htmlFor={nameId} className="block text-sm font-medium">Display Name</label><input id={nameId} value={displayName} onChange={event => setDisplayName(event.target.value)} className="w-full rounded-lg border bg-background px-3 py-2" /></div>
          <div className="space-y-1"><label htmlFor={bioId} className="block text-sm font-medium">Bio</label><textarea id={bioId} value={bio} onChange={event => setBio(event.target.value)} rows={4} className="w-full resize-y rounded-lg border bg-background px-3 py-2" /></div>
          <p className="text-xs text-muted-foreground">Display name: up to 64 characters. Bio: up to 256 characters. Images: JPEG or PNG, up to 1 MB each.</p>
          <ProfileImageField label="Avatar" currentUrl={currentAvatarUrl} hasImage={!!snapshot.record.avatar} value={avatar} onChange={setAvatar} disabled={saving} />
          <ProfileImageField label="Banner" currentUrl={currentBannerUrl} hasImage={!!snapshot.record.banner} value={banner} onChange={setBanner} disabled={saving} />
        </fieldset>
        <DialogFooter><DialogClose render={<Button variant="outline" />} disabled={saving}>Cancel</DialogClose><Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save Profile"}</Button></DialogFooter>
      </form> : null}
    </DialogContent>
  </Dialog>;
}
