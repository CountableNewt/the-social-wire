"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { SocialLabelList, SocialLabelListProvider } from "./SocialLabelList";
import { socialProfilePageHref } from "@/lib/socialProfileNavigation";
import { SocialLabelerAvatar } from "@/components/Social/SocialLabelerAvatar";
import { LABELS, moderateProfile } from "@atproto/api";
import { ActorTypeaheadInput } from "@/components/ActorTypeaheadInput";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useSocialModerationSettings } from "@/hooks/useSocialModerationSettings";
import { BUILTIN_SOCIAL_LABELS, socialLabelVisibility, type SocialLabelerChange } from "@/lib/socialModerationClient";
import { toast } from "@/lib/toast";

const SAVE_TOAST = "social-moderation";

export function SocialModerationSettingsSection() {
  const { session } = useAuth();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const openRecovery = () => { if (window.location.hash === "#social-moderation") setOpen(true); };
    openRecovery();
    window.addEventListener("hashchange", openRecovery);
    return () => window.removeEventListener("hashchange", openRecovery);
  }, []);
  return <section id="social-moderation" aria-labelledby="social-moderation-heading" className="border-t p-4 md:p-6">
    <div className="mx-auto flex max-w-2xl flex-col gap-3">
      <h2 id="social-moderation-heading" className="text-sm font-bold">Social Moderation</h2>
      <p className="text-sm text-muted-foreground">Choose labelers and how their labels appear in Social.</p>
      <Button className="self-start" variant="outline" disabled={!session} aria-expanded={open} onClick={() => setOpen(value => !value)}>{open ? "Close Moderation Settings" : "Manage Labelers"}</Button>
      {open && session ? <SocialLabelListProvider key={session.did}><SocialModerationControls /></SocialLabelListProvider> : null}
    </div>
  </section>;
}

function SocialModerationControls() {
  const { settings, lookup, change } = useSocialModerationSettings();
  const [actor, setActor] = useState("");
  const [removing, setRemoving] = useState<string>();
  const busy = change.isPending;
  const data = !settings.isError ? settings.data : undefined;
  const incomplete = data?.labelers.some(labeler => labeler.unavailable);
  function save(value: SocialLabelerChange, onSuccess?: () => void) {
    toast.close(SAVE_TOAST);
    change.mutate(value, {
      onSuccess,
      onError: error => { toast.error("Could Not Update Moderation Settings", { id: SAVE_TOAST, description: error.message }); },
    });
  }
  const identity = (profile: NonNullable<typeof data>["labelers"][number]["profile"]) => {
    if (!data || incomplete) return { name: profile.did, avatar: undefined };
    const decision = moderateProfile(profile, data.moderation);
    const blocked = (context: "profileList" | "displayName" | "avatar") => {
      const ui = decision.ui(context); return ui.filter || ui.blur || ui.noOverride;
    };
    const hidden = blocked("profileList") || blocked("displayName");
    return {
      name: hidden ? profile.did : profile.displayName || `@${profile.handle}`,
      avatar: hidden || blocked("avatar") ? undefined : profile.avatar,
    };
  };
  return <div className="flex flex-col gap-4">
    {settings.isPending ? <p role="status">Loading Labelers…</p> : null}
    {settings.error ? <p role="alert">{settings.error.message}</p> : null}
    {settings.isError ? <Button variant="outline" onClick={() => { void settings.refetch(); }}>Retry</Button> : null}
    {data ? <>
      {incomplete ? <div role="status" className="rounded-xl border p-3 text-sm">
        <p>Some Labelers Are Unavailable. Your subscriptions have been kept. Retry or remove an unavailable labeler to restore Social.</p>
        <Button className="mt-2" variant="outline" disabled={settings.isFetching || busy} onClick={() => { void settings.refetch(); }}>Retry Unavailable Labelers</Button>
      </div> : null}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={data.moderation.prefs.adultContentEnabled} disabled={busy} onChange={event => save({type:"adult",enabled:event.target.checked})} />Enable Adult Content</label>
      {(Object.entries(BUILTIN_SOCIAL_LABELS) as [keyof typeof BUILTIN_SOCIAL_LABELS,string][]).map(([label,name]) => {
        const current = socialLabelVisibility(LABELS[label]!,data.moderation);
        const selected = change.isPending && change.variables?.type === "builtin" && change.variables.label === label
          ? change.variables.visibility : current.visibility;
        return <fieldset key={label} disabled={busy || current.disabled} className="min-w-0 space-y-1"><legend className="text-sm font-medium">{name}</legend>
          <div className="flex flex-wrap gap-1">{(["ignore","warn","hide"] as const).map((visibility,index) => <Button key={visibility} size="sm" variant={selected===visibility?"selected":"outline"} aria-pressed={selected===visibility} onClick={() => save({type:"builtin",label,visibility})}>{["Show","Warn","Hide"][index]}</Button>)}</div>
          {current.disabled ? <p className="text-xs text-muted-foreground">Adult Content Is Disabled.</p> : null}
        </fieldset>;
      })}
      <h3 className="text-sm font-semibold">Active Labelers</h3>
      {!data.labelers.length ? <p className="text-sm text-muted-foreground">No Active Labelers</p> : null}
      {data.labelers.map(labeler => {
        const { name, avatar } = identity(labeler.profile);
        return <div key={labeler.did} className="flex flex-col gap-3 rounded-xl border p-3">
        <div className="flex flex-wrap items-center gap-2"><h4 className="min-w-0 flex-1 break-words font-medium">
          <Link className="flex items-center gap-2 hover:underline" href={socialProfilePageHref(labeler.did)}>
            <SocialLabelerAvatar className="size-8 rounded-md" avatar={avatar} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          </Link>
        </h4>
          {labeler.mandatory ? <span className="text-xs text-muted-foreground">Required</span> : <Button variant="outline" disabled={busy} onClick={() => setRemoving(labeler.did)}>Remove Labeler</Button>}
        </div>
        {labeler.unavailable ? <p className="text-sm text-muted-foreground">{labeler.mandatory ? "Required Labeler Unavailable. Retry when its service is available." : "Labeler Unavailable. Its service may be offline or shut down. You can still remove this subscription."}</p>
          : !labeler.definitions.length ? <p className="text-sm text-muted-foreground">This Labeler Has No Configurable Labels.</p> : null}
        <SocialLabelList labeler={labeler} moderation={data.moderation} busy={busy} pending={change.isPending ? change.variables : undefined} onChange={value => save(value)} />
      </div>;
      })}
      {removing ? <div role="group" aria-label="Confirm Labeler Removal" className="rounded-xl border p-3 text-sm">
        <p>Remove This Labeler?</p><div className="mt-2 flex flex-wrap gap-2"><Button variant="outline" disabled={busy} onClick={() => setRemoving(undefined)}>Cancel</Button><Button variant="destructive" disabled={busy} onClick={() => { save({ type: "unsubscribe", did: removing }, () => setRemoving(undefined)); }}>Confirm Removal</Button></div>
      </div> : null}
      <form className="flex flex-col gap-2" onSubmit={event => { event.preventDefault(); lookup.mutate(actor); }}>
        <label htmlFor="social-labeler-search" className="text-sm font-semibold">Add Labeler</label>
        <ActorTypeaheadInput id="social-labeler-search" value={actor} onValueChange={value => { setActor(value); lookup.reset(); }} placeholder="Handle or DID" disabled={busy || lookup.isPending} />
        {lookup.error ? <p role="alert" className="text-sm text-destructive">{lookup.error.message}</p> : null}
        <Button className="self-start" variant="outline" type="submit" disabled={!actor.trim() || lookup.isPending || busy}>Find Labeler</Button>
      </form>
      {lookup.data ? <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 break-words text-sm">{identity(lookup.data.profile).name}</span><Button disabled={busy || data.labelers.some(item => item.did === lookup.data.did)} onClick={() => save({ type: "subscribe", did: lookup.data.did }, () => { lookup.reset(); setActor(""); })}>Subscribe</Button></div> : null}
    </> : null}
  </div>;
}
