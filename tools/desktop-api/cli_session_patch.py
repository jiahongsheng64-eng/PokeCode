"""Checked adaptation of the supported CloudCLI provider to reusable official SDK queries."""
from pathlib import Path
import argparse
import hashlib
import os

IMPORT="import { cliSessions as safeCodeCliSessions } from './safecode-session-runtime.mjs'; // Safe Code CLI reuse v1\n"
ACCOUNT_IMPORT="import { applyAccountOptions as applySafeCodeAccountOptions } from './safecode-accounts.mjs';\n"

def replace_once(source,old,new):
    if source.count(old)!=1:raise ValueError('Unsupported CloudCLI session lifecycle: '+old[:90])
    return source.replace(old,new,1)

def streaming_input(source):
    # Check the final, provider-built message before acquiring or resuming a CLI.
    build='        const promptMessages = await buildPromptMessages(command, options.images, options.files, options.cwd);'
    verify='        safeCodeCliSessions.prepareAttachments(promptMessages, command, options);'
    if verify not in source:
        source=replace_once(source,build,build+'\n'+verify)
    if source.count(verify)!=1 or build+'\n'+verify not in source:
        raise ValueError('Unsupported CloudCLI attachment preparation')
    # Only the workbench supplies this per-dispatch capability. Never treat a
    # late task notification as the completion of a newly acquired SDK turn.
    bind='            steering: options.safecodeSteering,'
    if bind not in source:
        source=replace_once(source,'            messages: promptMessages,','            messages: promptMessages,\n'+bind)
    guard='if (heldForBackgroundWork && queryInstance.safeCodeResultSeen\n'
    if guard not in source:
        old="if (heldForBackgroundWork\n                && message.type === 'system'"
        source=replace_once(source,old,guard+"                && message.type === 'system'")
    # Both the normal path and the hooks fallback must await a live effort change.
    old='queryInstance = acquireTurn();'
    new='queryInstance = await acquireTurn();'
    if source.count(old)==2:
        source=source.replace(old,new)
    if old in source or source.count(new)!=2:
        raise ValueError('Unsupported CloudCLI effort handover')
    return source

def patched(source):
    source=source.replace('\r\n','\n')
    if 'Safe Code CLI reuse v1' in source:
        if not (source.startswith(ACCOUNT_IMPORT+IMPORT) or source.startswith(IMPORT)) or source.count(IMPORT)!=1 or source.count('safeCodeCliSessions.acquire(')!=1 or 'safeCodeSetHold(true)' not in source:
            raise ValueError('Incomplete reusable CLI provider adaptation')
        return streaming_input(source)
    if 'const activeSessions = new Map();' not in source or 'context.resolveProviderSessionId(sessionId)' not in source:
        raise ValueError('Unsupported CloudCLI native-session provider')
    source=replace_once(source,ACCOUNT_IMPORT,ACCOUNT_IMPORT+IMPORT) if ACCOUNT_IMPORT in source else IMPORT+source
    old="const superseding = Boolean(existing && existing.status === 'active' && existing.instance && existing.instance !== queryInstance);"
    source=replace_once(source,old,"const superseding = Boolean(existing && existing.status === 'active' && existing.instance && existing.instance !== queryInstance && !(existing.instance.safeCodeWorker && existing.instance.safeCodeWorker === queryInstance?.safeCodeWorker));")
    source=replace_once(source,'startTime: carried?.startTime || Date.now(),','startTime: queryInstance.safeCodeWorker?.startedAt || carried?.startTime || Date.now(),')
    old="    for (const task of backgroundWork.outstanding(sessionId)) {"
    source=replace_once(source,old,"    if (held.instance?.safeCodeWorker) return; // Compatible turns hand over without stopping background work.\n"+old)
    source=replace_once(source,"function removeSession(sessionId) {\n    activeSessions.delete(sessionId);","function removeSession(sessionId) {\n    const persistentWorker = activeSessions.get(sessionId)?.instance?.safeCodeWorker;\n    activeSessions.delete(sessionId);")
    source=replace_once(source,"    backgroundWork.clear(sessionId);\n    // See addSession:","    if (!persistentWorker || persistentWorker.dead) backgroundWork.clear(sessionId);\n    // See addSession:")
    source=replace_once(source,"            idleReleaseTimer = null;\n            releasePromptStream();","            idleReleaseTimer = null;\n            if (heldForBackgroundWork) return; // Active background work is not idle.\n            releasePromptStream();")
    start=source.index('        const createQuery = context.createQuery ?? query;')
    end=source.index('        // Track the query instance for abort capability',start)
    old=source[start:end]
    if old.count('createQuery({')!=2 or old.count('createHeldPromptStream(promptMessages)')!=2:raise ValueError('Unsupported SDK creation block')
    source=source[:start]+'''        const createQuery = context.createQuery ?? query;
        const acquireTurn = () => safeCodeCliSessions.acquire({
            key: sessionKey() ? JSON.stringify([ws?.userId ?? context.userId ?? null, sessionKey()]) : null,
            options: sdkOptions,
            forceNew: !!(options.resumeFromScratch || options.resumeAnchorId || options.forkSession),
            messages: promptMessages,
            createQuery,
            onDispose: (worker) => {
                const current = sessionKey() ? getSession(sessionKey()) : null;
                if (sessionKey() && (!current || current.instance?.safeCodeWorker === worker)) {
                    backgroundWork.clear(sessionKey());
                    sessionHistoryCache.invalidate(sessionKey());
                }
            }
        });
        try { queryInstance = acquireTurn(); }
        catch (error) {
            if (!sdkOptions.hooks || !/hook|Notification|matcher/i.test(String(error?.message))) throw error;
            delete sdkOptions.hooks;
            queryInstance = acquireTurn();
        }
        backgroundWorkPending = queryInstance.safeCodeHadBackground;
        heldForBackgroundWork = backgroundWorkPending;
        releasePromptStream = () => {
            queryInstance.safeCodeSetHold(heldForBackgroundWork);
            queryInstance.safeCodeRelease();
        };
''' +source[end:]
    source=replace_once(source,"                    heldForBackgroundWork = true;\n                    scheduleRelease();","                    heldForBackgroundWork = true;\n                    queryInstance.safeCodeSetHold(true);\n                    scheduleRelease();")
    source=source.replace('// Always close stdin — otherwise an aborted or failed run leaves the CLI\n        // process (and its MCP servers) alive until the server exits.','// Release this turn. Healthy streaming workers retain stdin until idle;\n        // failed or interrupted workers are discarded by the session pool.')
    return streaming_input(source)

def apply(provider,runtime,expected=None):
    provider,runtime=Path(provider),Path(runtime)
    if provider.is_symlink() or runtime.is_symlink():raise ValueError('Session runtime sources must be regular files')
    old=provider.read_bytes();digest=hashlib.sha256(old).hexdigest()
    if expected and digest!=expected:raise ValueError('Installed provider changed after inspection')
    new=patched(old.decode('utf-8-sig')).encode()
    target=provider.with_name('safecode-session-runtime.mjs')
    for file,data in [(target,runtime.read_bytes()),(provider,new)]:
        temporary=file.with_name(file.name+'.session-reuse-tmp')
        try:
            fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o644)
            with os.fdopen(fd,'wb') as out:out.write(data);out.flush();os.fsync(out.fileno())
            os.replace(temporary,file)
        finally:temporary.unlink(missing_ok=True)
    return {'previous':digest,'provider':hashlib.sha256(new).hexdigest(),'runtime':hashlib.sha256(target.read_bytes()).hexdigest()}

def main():
    import json
    parser=argparse.ArgumentParser();parser.add_argument('--provider',type=Path,required=True);parser.add_argument('--runtime',type=Path,required=True);parser.add_argument('--expected-sha256');args=parser.parse_args()
    print(json.dumps(apply(args.provider,args.runtime,args.expected_sha256)))

if __name__=='__main__':main()
