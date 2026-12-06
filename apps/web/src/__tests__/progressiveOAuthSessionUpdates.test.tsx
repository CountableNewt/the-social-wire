import { afterEach, expect, it, spyOn } from "bun:test";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { OAuthSession } from "@atproto/oauth-client-browser";
import * as Auth from "@/lib/auth";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { AT_PROTO_OAUTH_SCOPES } from "@/lib/atprotoOAuthScopes";
const restore: (()=>void)[]=[];
afterEach(()=>{cleanup();restore.splice(0).reverse().forEach(fn=>fn());window.localStorage.clear();});
const session=(did:string,fetchHandler:OAuthSession["fetchHandler"]=async()=>new Response("ok"))=>({did,fetchHandler,getTokenInfo:async()=>({scope:AT_PROTO_OAUTH_SCOPES})})as unknown as OAuthSession;
it("reloads only the updated active DID and fences late old requests without unmounting the reader",async()=>{
 const callback=spyOn(Auth,"pathnameIsOAuthCallbackRoute").mockReturnValue(true);restore.push(()=>callback.mockRestore());
 let apply!:ReturnType<typeof useAuth>["applyOAuthSession"],current:OAuthSession|null=null;
 function Reader(){const auth=useAuth();apply=auth.applyOAuthSession;current=auth.getOAuthSession();return <><p>{auth.session?.did}</p><input aria-label="Draft" defaultValue="Unpublished Reader Text"/></>;}
 const view=render(<AuthProvider><Reader/></AuthProvider>);
 const did="did:plc:update-active";
 const owner=spyOn(Auth,"getStoredOAuthDid").mockReturnValue(did);restore.push(()=>owner.mockRestore());
 let finish!:(value:Response)=>void;const response=new Promise<Response>(resolve=>{finish=resolve;});
 const old=session(did,async()=>response),fresh=session(did);
 await act(async()=>apply(old));
 callback.mockReturnValue(false);view.rerender(<AuthProvider><Reader/></AuthProvider>);
 const draft=screen.getByRole("textbox",{name:"Draft"})as HTMLInputElement;
 fireEvent.change(draft,{target:{value:"Held Unpublished Reader Text"}});
 let restoreFresh!:(value:OAuthSession)=>void;const pending=new Promise<OAuthSession>(resolve=>{restoreFresh=resolve;});
 const reload=spyOn(Auth,"restoreUpdatedOAuthSession").mockReturnValue(pending);restore.push(()=>reload.mockRestore());
 const invalidated:string[]=[];const remove=Auth.onOAuthSessionInvalidated(value=>invalidated.push(value));restore.push(remove);
 const late=Auth.authenticatedOAuthFetch(old,"/xrpc/private").catch(error=>error);
 await act(async()=>Auth.notifyOAuthSessionUpdated("did:plc:another-account"));expect(reload).not.toHaveBeenCalled();
 await act(async()=>Auth.notifyOAuthSessionUpdated(did));
 await waitFor(()=>expect(reload).toHaveBeenCalledWith(did));
 expect(screen.getByRole("textbox",{name:"Draft"})).toBe(draft);expect(draft.value).toBe("Held Unpublished Reader Text");
 await expect(Auth.authenticatedOAuthFetch(old,"/xrpc/private")).rejects.toThrow("Permissions Changed");
 await act(async()=>restoreFresh(fresh));await waitFor(()=>expect(current).toBe(fresh));
 finish(new Response(null,{status:401}));expect((await late).name).toBe("AbortError");expect(invalidated).toEqual([]);
 expect(screen.getByText(did)).toBeTruthy();expect(screen.getByRole("textbox",{name:"Draft"})).toBe(draft);expect(draft.value).toBe("Held Unpublished Reader Text");
});
it("an update restore failure holds the editor without exposing stale OAuth and permits a later update retry",async()=>{
 const callback=spyOn(Auth,"pathnameIsOAuthCallbackRoute").mockReturnValue(true);restore.push(()=>callback.mockRestore());
 let apply!:ReturnType<typeof useAuth>["applyOAuthSession"],current:OAuthSession|null=null;
 function Reader(){const auth=useAuth();apply=auth.applyOAuthSession;current=auth.getOAuthSession();return <><p>{auth.session?.did}</p><input aria-label="Held Editor" defaultValue=""/></>;}
 const did="did:plc:update-retry",old=session(did),fresh=session(did);
 const reload=spyOn(Auth,"restoreUpdatedOAuthSession").mockRejectedValueOnce(new Error("temporary network failure")).mockResolvedValue(fresh);restore.push(()=>reload.mockRestore());
 const owner=spyOn(Auth,"getStoredOAuthDid").mockReturnValue(did);restore.push(()=>owner.mockRestore());
 const view=render(<AuthProvider><Reader/></AuthProvider>);await act(async()=>apply(old));
 callback.mockReturnValue(false);view.rerender(<AuthProvider><Reader/></AuthProvider>);
 const editor=screen.getByRole("textbox",{name:"Held Editor"})as HTMLInputElement;
 fireEvent.change(editor,{target:{value:"Unsent Local Changes"}});
 await act(async()=>Auth.notifyOAuthSessionUpdated(did));expect(screen.getByText(did)).toBeTruthy();expect(current as OAuthSession|null).toBeNull();
 expect(screen.getByRole("textbox",{name:"Held Editor"})).toBe(editor);expect(editor.value).toBe("Unsent Local Changes");
 await act(async()=>Auth.notifyOAuthSessionUpdated(did));await waitFor(()=>expect(current).toBe(fresh));
 expect(screen.getByRole("textbox",{name:"Held Editor"})).toBe(editor);expect(editor.value).toBe("Unsent Local Changes");
});

it("same-key refresh during a successful mutation does not abort or trigger a handle reload", async()=>{
 const did="did:plc:ordinary-refresh";
 const key={jwk:{kty:"EC",crv:"P-256",x:"public-x",y:"public-y",d:"private-field-not-compared"}};
 const current={did,server:{dpopKey:key},fetchHandler:async()=>{
   Auth.notifyOAuthSessionUpdated(did,{jwk:{...key.jwk,d:"different-private-field"}});
   return new Response("published",{status:200});
 }}as unknown as OAuthSession;
 let updates=0;const remove=Auth.onOAuthSessionUpdated(value=>{if(value===did)updates++;});restore.push(remove);
 expect((await Auth.authenticatedOAuthFetch(current,"/xrpc/com.atproto.repo.createRecord",{method:"POST"})).status).toBe(200);
 expect(updates).toBe(0);
 Auth.notifyOAuthSessionUpdated(did,{jwk:{...key.jwk,x:"replacement-public-x"}});
 expect(updates).toBe(1);
 await expect(Auth.authenticatedOAuthFetch(current,"/xrpc/com.atproto.repo.createRecord",{method:"POST"})).rejects.toThrow("Permissions Changed");
});

it("a changed key during an acknowledged mutation keeps its successful response", async()=>{
 const did="did:plc:acknowledged-write";
 const key={jwk:{kty:"EC",crv:"P-256",x:"write-old-x",y:"write-y"}};
 const old={did,server:{dpopKey:key},fetchHandler:async()=>{
  Auth.notifyOAuthSessionUpdated(did,{jwk:{...key.jwk,x:"write-new-x"}});
  return new Response("published-once",{status:200});
 }}as unknown as OAuthSession;
 const result=await Auth.authenticatedOAuthFetch(old,"/xrpc/com.atproto.repo.createRecord",{method:"POST"});
 expect(result.status).toBe(200);expect(await result.text()).toBe("published-once");
 await expect(Auth.authenticatedOAuthFetch(old,"/xrpc/com.atproto.repo.createRecord",{method:"POST"})).rejects.toThrow("Permissions Changed");
});
