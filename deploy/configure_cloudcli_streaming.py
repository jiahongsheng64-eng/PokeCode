"""Enable real Claude SDK text deltas in an existing CloudCLI runtime module."""
import argparse
from pathlib import Path
import subprocess


def patch(source):
    option = '    const sdkOptions = {};'
    enabled = option + '\n    sdkOptions.includePartialMessages = true; // Safe Code streaming'
    anchor = '            // Transform and normalize message via adapter'
    delta = '''            // Safe Code: forward real SDK deltas; completed assistant messages remain unchanged.
            if (message.type === 'stream_event') {
                const part = message.event;
                if (part?.type === 'content_block_delta' && part.delta?.type === 'text_delta'
                    && typeof part.delta.text === 'string' && part.delta.text) {
                    ws.send(createNormalizedMessage({kind:'stream_delta', content:part.delta.text,
                        sessionId:capturedSessionId || sessionId || null, provider:'claude',
                        ...(message.parent_tool_use_id ? {parentToolUseId:message.parent_tool_use_id} : {})}));
                }
                continue;
            }
'''
    if enabled not in source:
        if source.count(option) != 1:
            raise ValueError('Unknown CloudCLI SDK options layout; no files changed')
        source = source.replace(option, enabled)
    if delta not in source:
        if source.count(anchor) != 1:
            raise ValueError('Unknown CloudCLI event loop; no files changed')
        source = source.replace(anchor, delta + anchor)
    return source


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('module', type=Path)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--node', default='node')
    args = parser.parse_args()
    original = args.module.read_text(encoding='utf-8')
    updated = patch(original)
    subprocess.run([args.node, '--input-type=module', '--check'], input=updated,
                   text=True, check=True, capture_output=True)
    if args.apply and updated != original:
        args.module.write_text(updated, encoding='utf-8')
    print('Streaming enabled' if updated == original or args.apply else 'Streaming change validated; pass --apply to write')


if __name__ == '__main__':
    main()
