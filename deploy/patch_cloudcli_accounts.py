"""Install the version-checked SDK account adapter without changing saved logins."""
import argparse
import hashlib
import os
from pathlib import Path

IMPORT="import { applyAccountOptions as applySafeCodeAccountOptions } from './safecode-accounts.mjs';\n"
OLD='sdkOptions.env = buildClaudeSdkEnv();'
NEW=OLD+'\n    applySafeCodeAccountOptions(sdkOptions, options); // Safe Code account isolation v1'
LATE='    return sdkOptions;\n}\n/**'
LATE_NEW='    applySafeCodeAccountOptions(sdkOptions, options); // Safe Code account isolation v2\n'+LATE
RESULT="            if (message.type === 'result') {"
RESULT_NEW=RESULT+'''
                // Preserve the official SDK failure instead of reporting exitCode 0.
                if (message.is_error === true || (typeof message.subtype === 'string' && message.subtype !== 'success')) {
                    throw new Error((Array.isArray(message.errors) ? message.errors.join('; ') : message.result) || 'Claude SDK returned an unsuccessful result');
                } // Safe Code result status v1'''
INDEX_IMPORT="import { resolveSessionProject as resolveSafeCodeSessionProject } from './safecode-accounts.mjs';\n"
INDEX_OLD='        const existingSessionName = existingSession?.custom_name;'
INDEX_NEW='        parsed.projectPath = resolveSafeCodeSessionProject(filePath, parsed.projectPath, existingSession?.project_path); // Safe Code replica project v1\n'+INDEX_OLD
INDEX_V2=INDEX_NEW.replace(INDEX_OLD,'        if (!parsed.projectPath) return null; // Ignore superseded native copies\n'+INDEX_OLD)

def patched_index(source):
    if source.count(INDEX_V2)==1 and source.startswith(INDEX_IMPORT):return source
    if source.count(INDEX_NEW)==1 and source.startswith(INDEX_IMPORT):return source.replace(INDEX_NEW,INDEX_V2)
    if source.count(INDEX_OLD)!=1 or 'Safe Code replica project' in source or 'extractFirstValidJsonlData' not in source:
        raise ValueError('Unsupported CloudCLI session index source')
    return INDEX_IMPORT+source.replace(INDEX_OLD,INDEX_V2)

def patched(source):
    if source.count(LATE_NEW)==1 and source.count(RESULT_NEW)==1 and source.startswith(IMPORT):return source
    if source.count(NEW)==1 and source.startswith(IMPORT):source=source[len(IMPORT):].replace(NEW,OLD)
    if source.count(OLD)!=1 or 'Safe Code account isolation' in source:raise ValueError('Unsupported CloudCLI provider source')
    if '...options,' not in source or 'providerSessionId,' not in source or 'createQuery({' not in source:raise ValueError('CloudCLI SDK runtime layout changed')
    if source.count(LATE)!=1 or source.count(RESULT)!=1:raise ValueError('Unsupported SDK option/result layout')
    return IMPORT+source.replace(LATE,LATE_NEW).replace(RESULT,RESULT_NEW)

def apply(provider,adapter):
    if provider.is_symlink() or adapter.is_symlink():raise ValueError('Adapter source must be regular files')
    index=provider.with_name('claude-session-synchronizer.provider.js')
    if index.is_symlink():raise ValueError('Session index must be a regular file')
    original=provider.read_bytes();result=patched(original.decode()).encode();target=provider.with_name('safecode-accounts.mjs')
    index_result=patched_index(index.read_text()).encode()
    for path,content in ((target,adapter.read_bytes()),(provider,result),(index,index_result)):
        temporary=path.with_suffix(path.suffix+'.safecode-tmp')
        try:
            fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o644)
            with os.fdopen(fd,'wb') as stream:stream.write(content);stream.flush();os.fsync(stream.fileno())
            os.replace(temporary,path)
        finally:temporary.unlink(missing_ok=True)
    return {'before':hashlib.sha256(original).hexdigest(),'after':hashlib.sha256(result).hexdigest(),'adapter':hashlib.sha256(target.read_bytes()).hexdigest(),'sessionIndex':hashlib.sha256(index_result).hexdigest()}

if __name__=='__main__':
    import json
    parser=argparse.ArgumentParser();parser.add_argument('--provider',type=Path,required=True);parser.add_argument('--adapter',type=Path,required=True);args=parser.parse_args();print(json.dumps(apply(args.provider,args.adapter)))
